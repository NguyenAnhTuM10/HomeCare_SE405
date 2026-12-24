// Service dùng chung: khóa đơn con và ghi dấu vết trong cùng giao dịch.
import { Injectable } from '@nestjs/common';
import {
  ORDER_NOTIFICATION_EVENT,
  ServerEvent,
  type NotificationData,
  type OrderNotificationTemplate,
  type ReturnStatus,
  type SellerOrderStatus,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { OrderRepository } from '../repository/order.repository';

import { UserDirectoryService } from '../../identity';
export type LockedOrder = Awaited<ReturnType<OrderRepository['lock']>>;
export type OrderContext = { tx: DbClient; row: LockedOrder; now: Date };
export const HOUR = 3600000;

export function requireBuyer(row: LockedOrder, userId: string) {
  if (row.order.buyerId !== userId) throw AppException.notFound();
}
export function requireSeller(row: LockedOrder, userId: string) {
  if (row.sellerId !== userId) throw AppException.notFound();
}

@Injectable()
export class FulfilmentService {
  constructor(
    readonly db: PrismaService,
    private readonly repo: OrderRepository,
    readonly audit: AuditService,
    private readonly outbox: OutboxService,
    readonly users: UserDirectoryService,
  ) {}

  locked<T>(id: string, work: (ctx: OrderContext) => Promise<T>) {
    return this.db.$transaction(async (tx) => {
      const row = await this.repo.lock(id, tx);
      // Thời điểm trước khi chờ khóa có thể vẫn nằm trong hạn.
      return work({ tx, row, now: await this.repo.now(tx) });
    });
  }

  notify<T extends OrderNotificationTemplate>(
    tx: DbClient,
    userId: string,
    template: T,
    sellerOrderId: string,
    data: NotificationData[T],
  ) {
    return this.outbox.enqueue(tx, {
      type: ORDER_NOTIFICATION_EVENT,
      aggregateType: 'seller_order',
      aggregateId: sellerOrderId,
      payload: { userId, template, data },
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
    await tx.orderStatusHistory.create({
      data: { sellerOrderId, actorId, action, status, returnStatus, createdAt: now },
    });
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
    // Mỗi sự kiện chỉ mang một người nhận. Nội dung gửi ra socket chỉ gồm mã đơn con.
    for (const userId of [row.order.buyerId, row.sellerId]) {
      await this.outbox.enqueue(tx, {
        type: ServerEvent.ORDER_UPDATED,
        aggregateType: 'seller_order',
        aggregateId: sellerOrderId,
        payload: { userId, sellerOrderId },
      });
    }
  }
}
