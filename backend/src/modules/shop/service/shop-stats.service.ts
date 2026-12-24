/** Số đã bán và điểm đánh giá của shop, cập nhật trong giao dịch của đơn hàng. */
import { Injectable } from '@nestjs/common';
import type { DbClient } from '../../../common/prisma/prisma.service';

/**
 * Luôn ghi shop trước rồi tới sản phẩm theo id tăng dần: đặt hàng cũng khóa theo thứ tự đó (ShopStockService.reserve),
 * nên một đơn hoàn tất và một đơn mới cho cùng sản phẩm không chờ chéo nhau.
 */
@Injectable()
export class ShopStatsService {
  /** Gọi khi đơn con hoàn tất, nên đơn hủy hoặc trả không được tính là đã bán. */
  async addSold(ownerId: string, lines: { productId: string; qty: number }[], tx: DbClient) {
    const sold = new Map<string, number>();
    for (const { productId, qty } of lines) sold.set(productId, (sold.get(productId) ?? 0) + qty);
    const total = lines.reduce((sum, { qty }) => sum + qty, 0);
    if (!total) return;
    await tx.shop.update({ where: { ownerId }, data: { soldCount: { increment: total } } });
    for (const id of [...sold.keys()].sort())
      await tx.shopProduct.update({
        where: { id },
        data: { soldCount: { increment: sold.get(id) } },
      });
  }

  /** Một đánh giá cho đơn con được tính cho shop và cho từng sản phẩm trong đơn. */
  async addRating(ownerId: string, productIds: string[], rating: number, tx: DbClient) {
    const data = { ratingSum: { increment: rating }, ratingCount: { increment: 1 } };
    await tx.shop.update({ where: { ownerId }, data });
    for (const id of [...new Set(productIds)].sort())
      await tx.shopProduct.update({ where: { id }, data });
  }
}
