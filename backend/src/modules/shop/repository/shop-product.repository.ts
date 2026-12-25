/**
 * Repository sản phẩm, phân loại và tồn kho. Thứ tự khóa dùng chung cho cả module: gian hàng → sản phẩm → phân loại,
 * trong mỗi bảng thì theo id tăng dần, để đặt hàng, sửa hàng và ghi số đã bán không chờ chéo nhau.
 */
import { Injectable } from '@nestjs/common';
import { SHOP_STOCK_MAX, type MarketQuery } from '@homecare/shared';
import {
  boundary,
  direction,
  type MarketKey,
  type ModelMatch,
} from '../../../common/market/market-page';
import { oldestLiveCut } from '../../../common/market/commission';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { Prisma } from '../../../generated/prisma/client';

const withVariants = {
  variants: { orderBy: [{ position: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.ShopProductInclude;
const forCatalog = {
  shop: true,
  variants: { select: { available: true } },
} satisfies Prisma.ShopProductInclude;
const newestFirst = [
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.ShopProductOrderByWithRelationInput[];
/** Người mua chỉ thấy sản phẩm đang bán của gian hàng đang mở. */
const onSale = {
  status: 'ACTIVE',
  shop: { status: 'ACTIVE' },
} satisfies Prisma.ShopProductWhereInput;
const activeShop = {
  include: { _count: { select: { products: { where: { status: 'ACTIVE' } } } } },
} satisfies Prisma.ShopDefaultArgs;

export type ProductRow = Prisma.ShopProductGetPayload<{ include: typeof withVariants }>;
export type CatalogRow = Prisma.ShopProductGetPayload<{ include: typeof forCatalog }> & {
  commissionCuts?: { oldPercent: number; cutAt: Date }[];
};
type LockedShop = { id: string; status: string };

@Injectable()
export class ShopProductRepository {
  constructor(private readonly db: PrismaService) {}

  // ---- Đọc ----
  listByOwner(ownerId: string) {
    return this.db.shopProduct.findMany({
      where: { shop: { ownerId } },
      include: withVariants,
      orderBy: newestFirst,
    });
  }

  listOnSale(shopId: string) {
    return this.db.shopProduct.findMany({
      where: { shopId, ...onSale },
      include: withVariants,
      orderBy: newestFirst,
    });
  }

  findOnSale(id: string) {
    return this.db.shopProduct.findUnique({
      where: { id, ...onSale },
      include: { ...withVariants, shop: activeShop },
    });
  }

  /** Kèm các lần hạ hoa hồng còn hiệu lực, vì thẻ đọc theo id là lúc cần tính công giới thiệu. */
  findCards(ids: string[], now: Date) {
    return this.db.shopProduct.findMany({
      where: { ...onSale, id: { in: ids } },
      include: { ...forCatalog, commissionCuts: { where: { cutAt: { gt: oldestLiveCut(now) } } } },
    });
  }

  search(query: MarketQuery, cursor: MarketKey | null, ownerId?: string) {
    const { sort, limit, q, district, category, minPrice, maxPrice, affiliateOnly } = query;
    const column = sortColumn(sort);
    return this.db.shopProduct.findMany({
      where: {
        status: 'ACTIVE',
        publishedAt: { not: null },
        shop: { status: 'ACTIVE', district, ownerId },
        category,
        priceMin: { gte: minPrice, lte: maxPrice },
        commissionPercent: affiliateOnly ? { gt: 0 } : undefined,
        AND: [
          q
            ? {
                OR: ['title', 'brand', 'model'].map((key) => ({
                  [key]: { contains: q, mode: 'insensitive' },
                })),
              }
            : {},
          ...(cursor ? [after(column, sort, cursor)] : []),
        ],
      },
      include: forCatalog,
      take: limit + 1,
      orderBy: [{ [column]: direction(sort) }, { id: 'desc' }],
    });
  }

  findSameModel({ category, modelKey, exclude }: ModelMatch) {
    return this.db.shopProduct.findMany({
      where: {
        ...onSale,
        category,
        modelKey,
        id: { not: exclude },
        variants: { some: { available: { gt: 0 } } },
      },
      orderBy: [{ priceMin: 'asc' }, { id: 'desc' }],
      take: 11,
      include: forCatalog,
    });
  }

  // ---- Sửa sản phẩm ----
  /** Giữ trạng thái gian hàng ổn định tới lúc ghi xong; `null` khi người này chưa có gian hàng. */
  async lockShopOf(ownerId: string, tx: DbClient): Promise<LockedShop | null> {
    const [shop] = await tx.$queryRaw<LockedShop[]>`
      SELECT id, status FROM shops WHERE owner_id = ${ownerId}::uuid FOR SHARE
    `;
    return shop ?? null;
  }

  /** Khóa gian hàng rồi tới sản phẩm của đúng chủ; `null` khi không phải hàng của người này. */
  async lockOwned(ownerId: string, id: string, tx: DbClient) {
    const [shop] = await tx.$queryRaw<LockedShop[]>`
      SELECT s.id, s.status FROM shops s JOIN shop_products p ON p.shop_id = s.id
      WHERE p.id = ${id}::uuid AND s.owner_id = ${ownerId}::uuid FOR SHARE OF s
    `;
    if (!shop) return null;
    await tx.$queryRaw`SELECT id FROM shop_products WHERE id = ${id}::uuid FOR UPDATE`;
    const product = await tx.shopProduct.findUniqueOrThrow({
      where: { id },
      include: withVariants,
    });
    return { shop, product };
  }

  create(data: Prisma.ShopProductUncheckedCreateInput, tx: DbClient) {
    return tx.shopProduct.create({ data, include: withVariants });
  }

  update(id: string, data: Prisma.ShopProductUncheckedUpdateInput, tx: DbClient) {
    return tx.shopProduct.update({ where: { id }, data, include: withVariants });
  }

  async addCommissionCut(productId: string, oldPercent: number, cutAt: Date, tx: DbClient) {
    await tx.shopCommissionCut.create({ data: { productId, oldPercent, cutAt } });
  }

  createVariant(data: Prisma.ShopVariantUncheckedCreateInput, tx: DbClient) {
    return tx.shopVariant.create({ data });
  }

  /** Khóa lạc quan theo `version`; `null` khi phân loại đã đổi từ lúc chủ shop mở ra. */
  async updateVariant(
    { id, productId, version }: { id: string; productId: string; version: number },
    data: { label?: string; price?: number },
    tx: DbClient,
  ) {
    const [variant] = await tx.shopVariant.updateManyAndReturn({
      where: { id, productId, version },
      data: { ...data, version: { increment: 1 } },
    });
    return variant ?? null;
  }

  /** Cộng trừ ngay tại database để không ghi đè số đơn hàng đang giữ; `null` khi vượt giới hạn. */
  async adjustStock(id: string, productId: string, delta: number, tx: DbClient) {
    const [variant] = await tx.shopVariant.updateManyAndReturn({
      where: {
        id,
        productId,
        available: { gte: Math.max(0, -delta), lte: SHOP_STOCK_MAX - delta },
      },
      data: { available: { increment: delta } },
    });
    return variant ?? null;
  }

  // ---- Đơn hàng giữ, trả hàng và ghi số đã bán ----
  /** Giữ trạng thái gian hàng và sản phẩm ổn định đến lúc ghi đơn. */
  async lockForSale(variantIds: string[], tx: DbClient) {
    const ids = Prisma.join(variantIds.map((id) => Prisma.sql`${id}::uuid`));
    await tx.$queryRaw`SELECT id FROM shops WHERE id IN (
      SELECT p.shop_id FROM shop_products p JOIN shop_variants v ON v.product_id = p.id
      WHERE v.id IN (${ids})
    ) ORDER BY id FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM shop_products WHERE id IN (
      SELECT product_id FROM shop_variants WHERE id IN (${ids})
    ) ORDER BY id FOR SHARE`;
  }

  /** Trừ tồn nếu còn đủ, đúng phiên bản và không phải hàng của chính người mua; `null` khi không giữ được. */
  async take(
    { variantId, qty, version }: { variantId: string; qty: number; version?: number },
    buyerId: string,
    tx: DbClient,
  ) {
    const { count } = await tx.shopVariant.updateMany({
      where: {
        id: variantId,
        available: { gte: qty },
        version,
        product: { status: 'ACTIVE', shop: { status: 'ACTIVE', ownerId: { not: buyerId } } },
      },
      data: { available: { decrement: qty } },
    });
    if (!count) return null;
    return tx.shopVariant.findUniqueOrThrow({
      where: { id: variantId },
      include: { product: { include: { shop: true } } },
    });
  }

  async giveBack(variantId: string, qty: number, tx: DbClient) {
    await tx.shopVariant.update({
      where: { id: variantId },
      data: { available: { increment: qty } },
    });
  }

  /** Ghi gian hàng trước rồi tới sản phẩm, cùng chiều với lúc đặt hàng khóa. */
  async addSold(ownerId: string, sold: Map<string, number>, tx: DbClient) {
    const total = [...sold.values()].reduce((sum, qty) => sum + qty, 0);
    await tx.shop.update({ where: { ownerId }, data: { soldCount: { increment: total } } });
    for (const id of [...sold.keys()].sort())
      await tx.shopProduct.update({
        where: { id },
        data: { soldCount: { increment: sold.get(id) } },
      });
  }

  async addRating(ownerId: string, productIds: string[], rating: number, tx: DbClient) {
    const data = { ratingSum: { increment: rating }, ratingCount: { increment: 1 } };
    await tx.shop.update({ where: { ownerId }, data });
    for (const id of [...new Set(productIds)].sort())
      await tx.shopProduct.update({ where: { id }, data });
  }
}

function sortColumn(sort: MarketQuery['sort']) {
  if (sort === 'NEWEST') return 'publishedAt';
  return sort === 'COMMISSION_DESC' ? 'commissionPercent' : 'priceMin';
}

/** Phân trang con trỏ: các dòng đứng sau dòng cuối của trang trước, theo đúng cột đang sắp xếp. */
function after(
  column: ReturnType<typeof sortColumn>,
  sort: MarketQuery['sort'],
  cursor: MarketKey,
): Prisma.ShopProductWhereInput {
  const { comparison, includeTie, tieId } = boundary(sort, 'PRODUCT', cursor);
  const value = column === 'publishedAt' ? new Date(cursor.value) : cursor.value;
  return {
    OR: [
      { [column]: { [comparison]: value } },
      ...(includeTie ? [{ [column]: value, id: tieId ? { lt: tieId } : undefined }] : []),
    ],
  };
}
