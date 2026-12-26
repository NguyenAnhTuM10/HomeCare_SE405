/**
 * Repository hoa hồng giới thiệu. RESERVED: đơn chưa trả tiền. PENDING: đã trả, chờ hết hạn báo lỗi.
 * AVAILABLE: đã về ví. CANCELLED: đơn hủy hoặc trả.
 */
import { Injectable } from '@nestjs/common';
import type { ItemRef } from '@homecare/shared';
import { itemColumns } from '../../../common/market/item-ref';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { CommissionStatus } from '../../../generated/prisma/client';

/** Đơn chưa trả tiền không tính là đơn trong thống kê. */
const counted = { in: ['PENDING', 'AVAILABLE'] } satisfies { in: CommissionStatus[] };
const withTitle = { orderItem: { select: { title: true } } } as const;

@Injectable()
export class CommissionRepository {
  constructor(private readonly db: PrismaService) {}

  findPending(sellerOrderId: string, tx: DbClient) {
    return tx.commission.findMany({
      where: { orderItem: { sellerOrderId }, status: 'PENDING' },
      include: withTitle,
    });
  }

  async makeAvailable(sellerOrderId: string, tx: DbClient) {
    await tx.commission.updateMany({
      where: { orderItem: { sellerOrderId }, status: 'PENDING' },
      data: { status: 'AVAILABLE' },
    });
  }

  async cancelOfSellerOrder(sellerOrderId: string, tx: DbClient) {
    await tx.commission.updateMany({
      where: { orderItem: { sellerOrderId } },
      data: { status: 'CANCELLED' },
    });
  }

  /** Lúc thu tiền xong hoặc đóng khoản thu: mọi hoa hồng đang giữ chỗ của cả đơn mẹ đi cùng một hướng. */
  async settleReserved(orderId: string, status: 'PENDING' | 'CANCELLED', tx: DbClient) {
    await tx.commission.updateMany({
      where: { orderItem: { sellerOrder: { orderId } }, status: 'RESERVED' },
      data: { status },
    });
  }

  /** Hoa hồng đã được nhận, tính vào số dư rút được. */
  async availableOf(referrerId: string, tx?: DbClient): Promise<number> {
    const { _sum } = await (tx ?? this.db).commission.aggregate({
      where: { referrerId, status: 'AVAILABLE' },
      _sum: { amount: true },
    });
    return _sum.amount ?? 0;
  }

  listOfReferrer(referrerId: string, tx: DbClient) {
    return tx.commission.findMany({
      where: { referrerId, status: { not: 'RESERVED' } },
      include: withTitle,
    });
  }

  /** Lượt bấm đã được tính cho một đơn trả tiền; đơn chưa trả, hủy hoặc trả hàng thì chưa tính là đã dùng. */
  async findUsedClicks(clickIds: string[], tx: DbClient) {
    if (!clickIds.length) return new Set<string>();
    const rows = await tx.commission.findMany({
      where: { clickId: { in: clickIds }, status: counted },
      select: { clickId: true },
    });
    return new Set(rows.map((row) => row.clickId));
  }

  // ---- Thống kê ----
  async sumByStatus(referrerId: string) {
    const rows = await this.db.commission.groupBy({
      by: ['status'],
      where: { referrerId },
      _sum: { amount: true },
    });
    return new Map(rows.map((row) => [row.status, row._sum.amount ?? 0]));
  }

  /** Hoa hồng của các đơn đã trả tiền từ `since`, lọc theo người giới thiệu hoặc theo món. */
  async listCounted(filter: { referrerId: string } | { item: ItemRef }, since: Date) {
    const rows = await this.db.commission.findMany({
      where: {
        status: counted,
        createdAt: { gte: since },
        ...('item' in filter
          ? { orderItem: itemColumns(filter.item) }
          : { referrerId: filter.referrerId }),
      },
      select: {
        referrerId: true,
        amount: true,
        status: true,
        orderItem: { select: { sellerOrderId: true, productId: true, listingId: true } },
      },
    });
    return rows.map(({ orderItem: { sellerOrderId, ...item }, status, ...row }) => ({
      ...row,
      status: status === 'AVAILABLE' ? ('AVAILABLE' as const) : ('PENDING' as const),
      sellerOrderId,
      item,
    }));
  }
}
