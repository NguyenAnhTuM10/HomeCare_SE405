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

  listOfReferrer(referrerId: string, tx: DbClient) {
    return tx.commission.findMany({
      where: { referrerId, status: { not: 'RESERVED' } },
      include: withTitle,
    });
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

  async listCounted(referrerId: string, since: Date) {
    const rows = await this.db.commission.findMany({
      where: { referrerId, status: counted, createdAt: { gte: since } },
      select: { amount: true, orderItem: { select: { productId: true, listingId: true } } },
    });
    return rows.map(({ amount, orderItem }) => ({ amount, item: orderItem }));
  }

  /** Số đơn và tiền hoa hồng mỗi người mang về cho một món. */
  async countByReferrer(ref: ItemRef, since: Date) {
    const rows = await this.db.commission.groupBy({
      by: ['referrerId'],
      where: { status: counted, createdAt: { gte: since }, orderItem: itemColumns(ref) },
      _count: { id: true },
      _sum: { amount: true },
    });
    return new Map(
      rows.map((row) => [row.referrerId, { orders: row._count.id, paid: row._sum.amount ?? 0 }]),
    );
  }
}
