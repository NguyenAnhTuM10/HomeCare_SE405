/** Layer service: quản lý sản phẩm và phân loại của chủ shop. */
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  SHOP_STOCK_MAX,
  SHOP_VARIANTS_MAX,
  type AddShopVariantInput,
  type CreateShopProductInput,
  type SetShopProductStatusInput,
  type UpdateShopProductInput,
  type UpdateShopVariantInput,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { AppException } from '../../../common/http/app.exception';
import { modelKey } from '../../../common/market/model-key';
import {
  assertNotInDebt,
  SELLER_BALANCE,
  type SellerBalance,
} from '../../../common/market/seller-balance';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { ShopProduct, ShopVariant } from '../../../generated/prisma/client';
import { PeopleDirectoryService } from '../../people';
import { ShopPhotoService, shopPhotoPath } from './shop-photo.service';
import { publicShop, shopCount } from './shop.service';

const missing = () => AppException.notFound('Không tìm thấy sản phẩm hoặc phân loại');
const invalid = (message: string) => new AppException('VALIDATION_FAILED', message, 400);
const variants = { orderBy: [{ position: 'asc' }, { id: 'asc' }] } as const;
const include = { variants: { orderBy: [...variants.orderBy] } };
const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
const variantDto = ({ id, label, price, available, version }: ShopVariant) => ({
  id,
  label,
  price,
  available,
  version,
});

function productDto(row: ShopProduct & { variants: ShopVariant[] }) {
  const {
    id,
    title,
    category,
    brand,
    model,
    description,
    commissionPercent,
    soldCount,
    ratingCount,
  } = row;
  return {
    id,
    title,
    category,
    brand,
    model,
    description,
    commissionPercent,
    soldCount,
    ratingCount,
    rating: ratingCount ? row.ratingSum / ratingCount : null,
    photoPaths: row.photoKeys.map((key) => shopPhotoPath(row.shopId, key)!),
    variants: row.variants.map(variantDto),
  };
}

function ownedDto(row: ShopProduct & { variants: ShopVariant[] }) {
  return {
    ...productDto(row),
    photoKeys: row.photoKeys,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class ShopProductService {
  constructor(
    private readonly db: PrismaService,
    private readonly photos: ShopPhotoService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly people: PeopleDirectoryService,
    @Optional() @Inject(SELLER_BALANCE) private readonly balance?: SellerBalance,
  ) {}

  async mine(ownerId: string) {
    const rows = await this.db.shopProduct.findMany({
      where: { shop: { ownerId } },
      include,
      orderBy,
    });
    return rows.map((row) => ownedDto(row));
  }

  async list(shopId: string, viewerId: string) {
    const shop = await this.db.shop.findUnique({
      where: { id: shopId, status: 'ACTIVE' },
      include: { ...shopCount, products: { where: { status: 'ACTIVE' }, include, orderBy } },
    });
    if (!shop) throw AppException.notFound('Không tìm thấy gian hàng');
    const summary = publicShop(shop, viewerId, await this.people.publicId(shop.ownerId));
    return shop.products.map((row) => ({
      ...productDto(row),
      shop: summary,
      isMine: summary.isMine,
    }));
  }

  async detail(id: string, viewerId: string) {
    const row = await this.db.shopProduct.findUnique({
      where: { id, status: 'ACTIVE', shop: { status: 'ACTIVE' } },
      include: { ...include, shop: { include: shopCount } },
    });
    if (!row) throw missing();
    const shop = publicShop(row.shop, viewerId, await this.people.publicId(row.shop.ownerId));
    return { ...productDto(row), shop, isMine: shop.isMine };
  }

  async create(ownerId: string, { variants: inputs, ...data }: CreateShopProductInput) {
    await this.photos.assertUploaded(ownerId, data.photoKeys);
    return this.db.$transaction(async (tx) => {
      const [shop] = await tx.$queryRaw<{ id: string; status: string }[]>`
        SELECT id, status FROM shops WHERE owner_id = ${ownerId}::uuid FOR SHARE
      `;
      if (!shop) throw AppException.conflict('SHOP_REQUIRED', 'Bạn cần mở gian hàng trước');
      if (shop.status !== 'ACTIVE')
        throw AppException.conflict('SHOP_SUSPENDED', 'Gian hàng đang bị treo');
      const { priceMin, priceMax } = priceBounds(inputs);
      const row = await tx.shopProduct.create({
        data: {
          ...data,
          shopId: shop.id,
          modelKey: modelKey(data.brand, data.model),
          priceMin,
          priceMax,
          variants: {
            create: inputs.map(({ label, price, stock }, position) => ({
              label,
              price,
              available: stock,
              position,
            })),
          },
        },
        include,
      });
      await this.recordStatus(tx, ownerId, row.id, null, row.status);
      return ownedDto(row);
    });
  }

  async update(ownerId: string, id: string, data: UpdateShopProductInput) {
    if (data.photoKeys) await this.photos.assertUploaded(ownerId, data.photoKeys);
    return this.db.$transaction(async (tx) => {
      const current = await this.lock(ownerId, id, tx);
      const row = await tx.shopProduct.update({
        where: { id },
        data: {
          ...data,
          modelKey: modelKey(
            data.brand ?? current.brand,
            data.model === undefined ? current.model : data.model,
          ),
        },
        include,
      });
      return ownedDto(row);
    });
  }

  async status(ownerId: string, id: string, { status }: SetShopProductStatusInput) {
    if (status === 'ACTIVE') await assertNotInDebt(ownerId, this.balance);
    return this.db.$transaction(async (tx) => {
      const row = await this.lock(ownerId, id, tx);
      if (row.status === status) return ownedDto(row);
      const updated = await tx.shopProduct.update({
        where: { id },
        data: {
          status,
          publishedAt: status === 'ACTIVE' ? new Date() : row.publishedAt,
        },
        include,
      });
      await this.recordStatus(tx, ownerId, id, row.status, status);
      return ownedDto(updated);
    });
  }

  async addVariant(ownerId: string, id: string, { label, price, stock }: AddShopVariantInput) {
    return this.db.$transaction(async (tx) => {
      const row = await this.lock(ownerId, id, tx);
      if (row.variants.length >= SHOP_VARIANTS_MAX) throw invalid('Đã đạt số phân loại tối đa');
      checkLabel(row.variants, label);
      const variant = await tx.shopVariant.create({
        data: { productId: id, label, price, available: stock, position: row.variants.length },
      });
      await tx.shopProduct.update({ where: { id }, data: priceBounds([...row.variants, variant]) });
      return variantDto(variant);
    });
  }

  async updateVariant(
    ownerId: string,
    id: string,
    variantId: string,
    { version, label, price }: UpdateShopVariantInput,
  ) {
    return this.db.$transaction(async (tx) => {
      const row = await this.lock(ownerId, id, tx);
      const current = row.variants.find((variant) => variant.id === variantId);
      if (!current) throw missing();
      if (label)
        checkLabel(
          row.variants.filter((variant) => variant.id !== variantId),
          label,
        );
      const [variant] = await tx.shopVariant.updateManyAndReturn({
        where: { id: variantId, productId: id, version },
        data: { label, price, version: { increment: 1 } },
      });
      if (!variant) throw AppException.conflict('ITEM_PRICE_CHANGED', 'Phân loại đã thay đổi');
      await tx.shopProduct.update({
        where: { id },
        data: priceBounds(row.variants.map((v) => (v.id === variantId ? variant : v))),
      });
      return variantDto(variant);
    });
  }

  async adjust(ownerId: string, productId: string, variantId: string, delta: number) {
    return this.db.$transaction(async (tx) => {
      const row = await this.lock(ownerId, productId, tx);
      if (!row.variants.some((variant) => variant.id === variantId)) throw missing();
      // Cộng trừ tại DB để không ghi đè số đã được đơn hàng giữ.
      const [variant] = await tx.shopVariant.updateManyAndReturn({
        where: {
          id: variantId,
          productId,
          available: { gte: Math.max(0, -delta), lte: SHOP_STOCK_MAX - delta },
        },
        data: { available: { increment: delta } },
      });
      if (!variant) throw AppException.conflict('ITEM_UNAVAILABLE', 'Tồn kho nằm ngoài giới hạn');
      return variantDto(variant);
    });
  }

  private async recordStatus(
    tx: DbClient,
    ownerId: string,
    id: string,
    from: ShopProduct['status'] | null,
    to: ShopProduct['status'],
  ) {
    const state = { from, to };
    await this.audit.record(
      {
        action: 'shop.product_status_changed',
        entityType: 'shop_product',
        entityId: id,
        actorId: ownerId,
        actorRole: 'CUSTOMER',
        metadata: state,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'shop.product_status_changed',
      aggregateType: 'shop_product',
      aggregateId: id,
      payload: { productId: id, ...state },
    });
  }

  private async lock(ownerId: string, id: string, tx: DbClient) {
    const [shop] = await tx.$queryRaw<{ id: string; status: string }[]>`
      SELECT s.id, s.status FROM shops s JOIN shop_products p ON p.shop_id = s.id
      WHERE p.id = ${id}::uuid AND s.owner_id = ${ownerId}::uuid FOR SHARE OF s
    `;
    if (!shop) throw missing();
    if (shop.status !== 'ACTIVE')
      throw AppException.conflict('SHOP_SUSPENDED', 'Gian hàng đang bị treo');
    await tx.$queryRaw`SELECT id FROM shop_products WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.shopProduct.findUniqueOrThrow({ where: { id }, include });
  }
}

function priceBounds(variants: { price: number }[]) {
  const prices = variants.map((variant) => variant.price);
  return { priceMin: Math.min(...prices), priceMax: Math.max(...prices) };
}

function checkLabel(variants: ShopVariant[], label: string) {
  if (variants.some((variant) => variant.label.toLowerCase() === label.toLowerCase()))
    throw invalid('Tên phân loại bị trùng');
}
