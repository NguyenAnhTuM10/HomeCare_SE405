/** Phần dùng chung của giao nhận, trả hàng và tua nhanh: khóa đơn con rồi làm việc, ghi dấu vết trong cùng giao dịch. */
import { Injectable } from '@nestjs/common';
import type { ReturnStatus, SellerOrderStatus } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { OrderRepository, type LockedOrder } from '../repository/order.repository';
import { OrderHistoryService } from './order-history.service';

export type OrderContext = { tx: DbClient; row: LockedOrder; now: Date };
export const HOUR = 3_600_000;

export function requireBuyer(row: LockedOrder, userId: string) {
  if (row.order.buyerId !== userId) throw AppException.notFound();
}
export function requireSeller(row: LockedOrder, userId: string) {
  if (row.sellerId !== userId) throw AppException.notFound();
}

@Injectable()
export class FulfilmentService {
  constructor(
    private readonly db: PrismaService,
    private readonly orders: OrderRepository,
    private readonly history: OrderHistoryService,
    private readonly audit: AuditService,
  ) {}

  locked<T>(id: string, work: (ctx: OrderContext) => Promise<T>) {
    return this.db.$transaction(async (tx) => {
      const row = await this.orders.lock(id, tx);
      if (!row) throw AppException.notFound();
      // Thời điểm trước khi chờ khóa có thể vẫn nằm trong hạn.
      return work({ tx, row, now: await this.orders.now(tx) });
    });
  }

  async record(
    { tx, row, now }: OrderContext,
    actorId: string | null,
    action: string,
    status: SellerOrderStatus = row.status,
    returnStatus: ReturnStatus | null = row.returnRequest?.status ?? null,
  ) {
    const sellerOrderId = row.id;
    await this.orders.addHistory(
      { sellerOrderId, actorId, action, status, returnStatus, createdAt: now },
      tx,
    );
    await this.audit.record(
      {
        entityType: 'seller_order',
        entityId: sellerOrderId,
        actorId,
        action,
        metadata: { status, returnStatus },
      },
      tx,
    );
    await this.history.refresh(tx, sellerOrderId, [row.order.buyerId, row.sellerId]);
  }
}
