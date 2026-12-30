/** Service sản phẩm: chủ shop quản lý sản phẩm, phân loại, tồn kho; người mua xem hàng đang bán. */
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  SHOP_VARIANTS_MAX,
  type AddShopVariantInput,
  type CreateShopProductInput,
  type SetShopProductStatusInput,
  type UpdateShopProductInput,
  type UpdateShopVariantInput,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { modelKey } from '../../../common/market/model-key';
import {
  assertNotInDebt,
  SELLER_BALANCE,
  type SellerBalance,
} from '../../../common/market/seller-balance';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { assertContentAllowed } from '../../../common/text/content-check';
import type { ShopProduct } from '../../../generated/prisma/client';
import { PeopleDirectoryService } from '../../people';
import { assertNewLabel, priceBounds } from '../domain/product-policy';
import { shopDto } from '../mapper/shop.mapper';
import { ownedProductDto, productDto, variantDto } from '../mapper/shop-product.mapper';
import { ShopProductRepository } from '../repository/shop-product.repository';
import { ShopRepository } from '../repository/shop.repository';
import { ShopPhotoService } from './shop-photo.service';

const missing = () => AppException.notFound('Không tìm thấy sản phẩm hoặc phân loại');

function assertOpen(shop: { status: string }) {
  if (shop.status !== 'ACTIVE')
    throw AppException.conflict('SHOP_SUSPENDED', 'Gian hàng đang bị treo');
}

@Injectable()
export class ShopProductService {
  constructor(
    private readonly db: PrismaService,
    private readonly products: ShopProductRepository,
    private readonly shops: ShopRepository,
    private readonly photos: ShopPhotoService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly people: PeopleDirectoryService,
    @Optional() @Inject(SELLER_BALANCE) private readonly balance?: SellerBalance,
  ) {}

  async mine(ownerId: string) {
    return (await this.products.listByOwner(ownerId)).map(ownedProductDto);
  }

  async list(shopId: string, viewerId: string) {
    const [row, products] = await Promise.all([
      this.shops.findActive(shopId),
      this.products.listOnSale(shopId),
    ]);
    if (!row) throw AppException.notFound('Không tìm thấy gian hàng');
    const shop = shopDto(row, viewerId, await this.people.publicId(row.ownerId));
    return products.map((product) => ({ ...productDto(product), shop, isMine: shop.isMine }));
  }

  async detail(id: string, viewerId: string) {
    const row = await this.products.findOnSale(id);
    if (!row) throw missing();
    const shop = shopDto(row.shop, viewerId, await this.people.publicId(row.shop.ownerId));
    return { ...productDto(row), shop, isMine: shop.isMine };
  }

  async create(ownerId: string, { variants, ...data }: CreateShopProductInput) {
    // Cùng bộ lọc với Cộng đồng: hàng cấm, lời thô tục không lên Chợ được (community.md mục 5).
    assertContentAllowed(data.title, data.description, data.brand, ...variants.map((v) => v.label));
    await this.photos.assertUploaded(ownerId, data.photoKeys);
    return this.db.$transaction(async (tx) => {
      const shop = await this.products.lockShopOf(ownerId, tx);
      if (!shop) throw AppException.conflict('SHOP_REQUIRED', 'Bạn cần mở gian hàng trước');
      assertOpen(shop);
      const row = await this.products.create(
        {
          ...data,
          shopId: shop.id,
          modelKey: modelKey(data.brand, data.model),
          ...priceBounds(variants),
          variants: {
            create: variants.map(({ label, price, stock }, position) => ({
              label,
              price,
              available: stock,
              position,
            })),
          },
        },
        tx,
      );
      await this.recordStatus(tx, ownerId, row.id, null, row.status);
      return ownedProductDto(row);
    });
  }

  async update(ownerId: string, id: string, data: UpdateShopProductInput) {
    assertContentAllowed(data.title, data.description, data.brand);
    if (data.photoKeys) await this.photos.assertUploaded(ownerId, data.photoKeys);
    return this.db.$transaction(async (tx) => {
      const current = await this.lock(ownerId, id, tx);
      const brand = data.brand ?? current.brand;
      const model = data.model === undefined ? current.model : data.model;
      const changes = { ...data, modelKey: modelKey(brand, model) };
      await this.recordCommission(tx, ownerId, current, data.commissionPercent);
      return ownedProductDto(await this.products.update(id, changes, tx));
    });
  }

  async status(ownerId: string, id: string, { status }: SetShopProductStatusInput) {
    if (status === 'ACTIVE') await assertNotInDebt(ownerId, this.balance);
    return this.db.$transaction(async (tx) => {
      const row = await this.lock(ownerId, id, tx);
      if (row.status === status) return ownedProductDto(row);
      const publishedAt = status === 'ACTIVE' ? new Date() : row.publishedAt;
      const updated = await this.products.update(id, { status, publishedAt }, tx);
      await this.recordStatus(tx, ownerId, id, row.status, status);
      return ownedProductDto(updated);
    });
  }

  async addVariant(ownerId: string, id: string, { label, price, stock }: AddShopVariantInput) {
    assertContentAllowed(label);
    return this.db.$transaction(async (tx) => {
      const { variants } = await this.lock(ownerId, id, tx);
      if (variants.length >= SHOP_VARIANTS_MAX)
        throw new AppException('VALIDATION_FAILED', 'Đã đạt số phân loại tối đa', 400);
      assertNewLabel(variants, label);
      const variant = await this.products.createVariant(
        { productId: id, label, price, available: stock, position: variants.length },
        tx,
      );
      await this.products.update(id, priceBounds([...variants, variant]), tx);
      return variantDto(variant);
    });
  }

  async updateVariant(
    ownerId: string,
    productId: string,
    id: string,
    { version, label, price }: UpdateShopVariantInput,
  ) {
    assertContentAllowed(label);
    return this.db.$transaction(async (tx) => {
      const { variants } = await this.lock(ownerId, productId, tx);
      const others = variants.filter((variant) => variant.id !== id);
      if (others.length === variants.length) throw missing();
      if (label) assertNewLabel(others, label);
      const key = { id, productId, version };
      const variant = await this.products.updateVariant(key, { label, price }, tx);
      if (!variant) throw AppException.conflict('ITEM_PRICE_CHANGED', 'Phân loại đã thay đổi');
      await this.products.update(productId, priceBounds([...others, variant]), tx);
      return variantDto(variant);
    });
  }

  async adjust(ownerId: string, productId: string, id: string, delta: number) {
    return this.db.$transaction(async (tx) => {
      const { variants } = await this.lock(ownerId, productId, tx);
      if (!variants.some((variant) => variant.id === id)) throw missing();
      const variant = await this.products.adjustStock(id, productId, delta, tx);
      if (!variant) throw AppException.conflict('ITEM_UNAVAILABLE', 'Tồn kho nằm ngoài giới hạn');
      return variantDto(variant);
    });
  }

  private async lock(ownerId: string, id: string, tx: DbClient) {
    const locked = await this.products.lockOwned(ownerId, id, tx);
    if (!locked) throw missing();
    assertOpen(locked.shop);
    return locked.product;
  }

  /** Hạ tỷ lệ thì nhớ mức cũ: bài và Trưng bày có từ trước còn được hưởng 30 ngày. */
  private async recordCommission(
    tx: DbClient,
    ownerId: string,
    { id, commissionPercent: from }: ShopProduct,
    to = from,
  ) {
    if (to === from) return;
    if (to < from) await this.products.addCommissionCut(id, from, new Date(), tx);
    await this.audit.record(
      {
        action: 'shop.product_commission_changed',
        entityType: 'shop_product',
        entityId: id,
        actorId: ownerId,
        actorRole: 'CUSTOMER',
        metadata: { from, to },
      },
      tx,
    );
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
}
