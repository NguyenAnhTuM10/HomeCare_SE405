// Lịch sử đơn con, audit và outbox cùng giao dịch với trạng thái và tiền.
import { Injectable } from '@nestjs/common';
import {
  ORDER_NOTIFICATION_EVENT,
  ServerEvent,
  type NotificationData,
  type OrderNotificationTemplate,
  type ReturnStatus,
  type SellerOrderStatus,
} from '@homecare/shared';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { assertSellerOrderTransition } from '../domain/seller-order.state';

type Group = { id: string; status: SellerOrderStatus };
@Injectable()
export class OrderHistoryService {
  constructor(
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}
  async transition(
    tx: DbClient,
    group: Group,
    status: SellerOrderStatus,
    action: string,
    actorId?: string,
  ) {
    assertSellerOrderTransition(group.status, status);
    const updated = await tx.sellerOrder.update({ where: { id: group.id }, data: { status } });
    await this.record(tx, updated, action, actorId);
  }
  async record(
    tx: DbClient,
    { id: sellerOrderId, status }: Group,
    action: string,
    actorId?: string,
    returnStatus?: ReturnStatus,
  ) {
    await tx.orderStatusHistory.create({
      data: { sellerOrderId, status, action, actorId, returnStatus },
    });
    await this.event(
      tx,
      sellerOrderId,
      action,
      { status, returnStatus: returnStatus ?? null },
      actorId,
    );
    await this.refreshBothSides(tx, sellerOrderId);
  }
  /** Một tin cho một người; module notifications gửi trong app và push sau khi giao dịch này commit. */
  async notify<T extends OrderNotificationTemplate>(
    tx: DbClient,
    userId: string,
    template: T,
    data: NotificationData[T],
    sellerOrderId: string,
  ) {
    await this.outbox.enqueue(tx, {
      type: ORDER_NOTIFICATION_EVENT,
      aggregateType: 'seller_order',
      aggregateId: sellerOrderId,
      payload: { userId, template, data },
    });
  }
  /** Báo hai bên tải lại đơn qua socket; chỉ gửi mã đơn con. */
  private async refreshBothSides(tx: DbClient, sellerOrderId: string) {
    const row = await tx.sellerOrder.findUniqueOrThrow({
      where: { id: sellerOrderId },
      select: { sellerId: true, order: { select: { buyerId: true } } },
    });
    for (const userId of [row.order.buyerId, row.sellerId])
      await this.outbox.enqueue(tx, {
        type: ServerEvent.ORDER_UPDATED,
        aggregateType: 'seller_order',
        aggregateId: sellerOrderId,
        payload: { userId, sellerOrderId },
      });
  }
  async event(
    tx: DbClient,
    id: string,
    action: string,
    metadata: Record<string, string | number | null>,
    actorId?: string,
    entityType = 'seller_order',
  ) {
    await this.audit.record({ action, entityType, entityId: id, actorId, metadata }, tx);
    await this.outbox.enqueue(tx, {
      type: action,
      aggregateType: entityType,
      aggregateId: id,
      payload: { id, ...metadata },
    });
  }
}
