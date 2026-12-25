/** Service số đã bán và điểm đánh giá, ghi trong giao dịch của đơn hàng. */
import { Injectable } from '@nestjs/common';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { ShopProductRepository } from '../repository/shop-product.repository';

@Injectable()
export class ShopStatsService {
  constructor(private readonly products: ShopProductRepository) {}

  /** Gọi khi đơn con hoàn tất, nên đơn hủy hoặc trả không được tính là đã bán. */
  async addSold(ownerId: string, lines: { productId: string; qty: number }[], tx: DbClient) {
    const sold = new Map<string, number>();
    for (const { productId, qty } of lines) sold.set(productId, (sold.get(productId) ?? 0) + qty);
    if (sold.size) await this.products.addSold(ownerId, sold, tx);
  }

  /** Một đánh giá cho đơn con được tính cho shop và cho từng sản phẩm trong đơn. */
  async addRating(ownerId: string, productIds: string[], rating: number, tx: DbClient) {
    await this.products.addRating(ownerId, productIds, rating, tx);
  }
}
