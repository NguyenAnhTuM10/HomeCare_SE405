/** Service tồn kho: giữ và trả hàng trong giao dịch do đơn hàng mở. */
import { Injectable } from '@nestjs/common';
import type { HomeCategory, ItemRef } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { assertPositiveQuantities, inLockOrder } from '../domain/product-policy';
import { ShopProductRepository } from '../repository/shop-product.repository';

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

/** Cổng mà module đơn hàng gọi; test thay được mà không cần database. */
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
  constructor(private readonly products: ShopProductRepository) {}

  // `version` bỏ trống thì không kiểm ở đây: đơn hàng vẫn so giá người mua đã thấy với giá hiện tại.
  async reserve(lines: (StockLine & { version?: number })[], buyerId: string, tx: DbClient) {
    if (!lines.length) return [];
    assertPositiveQuantities(lines);
    await this.products.lockForSale(
      lines.map(({ variantId }) => variantId),
      tx,
    );
    const reserved = new Map<string, SaleLine>();
    for (const line of inLockOrder(lines)) {
      const taken = await this.products.take(line, buyerId, tx);
      if (!taken)
        throw AppException.conflict('ITEM_UNAVAILABLE', 'Món đã hết hàng hoặc đã thay đổi');
      const { product, label, price } = taken;
      reserved.set(line.variantId, {
        ref: { kind: 'PRODUCT', id: product.id },
        variantId: line.variantId,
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
    for (const { variantId, qty } of inLockOrder(lines))
      await this.products.giveBack(variantId, qty, tx);
  }
}
