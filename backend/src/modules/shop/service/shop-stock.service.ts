/** Layer service: giữ và trả tồn trong giao dịch do đơn hàng mở. */
import { Injectable } from '@nestjs/common';
import type { HomeCategory, ItemRef } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { Prisma } from '../../../generated/prisma/client';

export interface SaleLine {
  ref: ItemRef;
  variantId: string | null;
  sellerId: string;
  category: HomeCategory;
  title: string;
  variantLabel: string | null;
  photoKey: string | null;
  unitPrice: number;
  district: string;
}
type StockLine = { variantId: string; qty: number };

export abstract class ShopStockService {
  abstract reserve(
    lines: (StockLine & { version?: number })[],
    buyerId: string,
    tx: DbClient,
  ): Promise<SaleLine[]>;
  abstract giveBack(lines: StockLine[], tx: DbClient): Promise<void>;
}

@Injectable()
export class PrismaShopStockService implements ShopStockService {
  // `version` bỏ trống thì không kiểm ở đây: đơn hàng vẫn so giá người mua đã thấy với giá hiện tại.
  async reserve(lines: (StockLine & { version?: number })[], buyerId: string, tx: DbClient) {
    if (!lines.length) return [];
    assertPositiveQuantities(lines);
    const ids = Prisma.join(lines.map(({ variantId }) => Prisma.sql`${variantId}::uuid`));
    // Giữ trạng thái shop và sản phẩm ổn định đến lúc ghi đơn, theo cùng thứ tự khóa.
    await tx.$queryRaw`SELECT id FROM shops WHERE id IN (
      SELECT p.shop_id FROM shop_products p JOIN shop_variants v ON v.product_id = p.id
      WHERE v.id IN (${ids})
    ) ORDER BY id FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM shop_products WHERE id IN (
      SELECT product_id FROM shop_variants WHERE id IN (${ids})
    ) ORDER BY id FOR SHARE`;
    const reserved = new Map<string, SaleLine>();
    for (const { variantId, qty, version } of ordered(lines)) {
      const result = await tx.shopVariant.updateMany({
        where: {
          id: variantId,
          available: { gte: qty },
          version,
          product: { status: 'ACTIVE', shop: { status: 'ACTIVE', ownerId: { not: buyerId } } },
        },
        data: { available: { decrement: qty } },
      });
      if (!result.count)
        throw AppException.conflict('ITEM_UNAVAILABLE', 'Món đã hết hàng hoặc đã thay đổi');
      const { price, label, product } = await tx.shopVariant.findUniqueOrThrow({
        where: { id: variantId },
        include: { product: { include: { shop: true } } },
      });
      reserved.set(variantId, {
        ref: { kind: 'PRODUCT', id: product.id },
        variantId,
        sellerId: product.shop.ownerId,
        category: product.category,
        title: product.title,
        variantLabel: label,
        photoKey: product.photoKeys[0] ?? null,
        unitPrice: price,
        district: product.shop.district,
      });
    }
    return lines.map(({ variantId }) => reserved.get(variantId)!);
  }

  async giveBack(lines: StockLine[], tx: DbClient) {
    assertPositiveQuantities(lines);
    for (const { variantId, qty } of ordered(lines)) {
      await tx.shopVariant.update({
        where: { id: variantId },
        data: { available: { increment: qty } },
      });
    }
  }
}

function ordered<T extends StockLine>(lines: T[]) {
  return [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId));
}

function assertPositiveQuantities(lines: StockLine[]) {
  if (lines.some(({ qty }) => !Number.isSafeInteger(qty) || qty <= 0))
    throw new AppException('VALIDATION_FAILED', 'Số lượng phải là số nguyên dương', 400);
}
