/** Service dấu vết: lịch sử đơn con, audit và outbox đi cùng giao dịch với trạng thái và tiền. */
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
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { assertSellerOrderTransition } from '../domain/seller-order.state';
import { OrderRepository } from '../repository/order.repository';

/** Đơn con kèm người mua, đủ để ghi dấu vết và báo cho cả hai bên. */
type Group = {
  id: string;
  sellerId: string;
  status: SellerOrderStatus;
  order: { buyerId: string };
};

@Injectable()
export class OrderHistoryService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /** Cách duy nhất để luồng tiền đổi trạng thái đơn con: qua bảng trạng thái, kèm dấu vết. */
  async transition(
    tx: DbClient,
    group: Group,
    status: SellerOrderStatus,
    action: string,
    actorId?: string,
  ) {
    assertSellerOrderTransition(group.status, status);
    await this.orders.updateGroup(group.id, { status }, tx);
    await this.record(tx, { ...group, status }, action, actorId);
  }

  async record(
    tx: DbClient,
    { id: sellerOrderId, sellerId, status, order }: Group,
    action: string,
    actorId?: string,
    returnStatus?: ReturnStatus,
  ) {
    await this.orders.addHistory({ sellerOrderId, status, action, actorId, returnStatus }, tx);
    const metadata = { status, returnStatus: returnStatus ?? null };
    await this.event(tx, sellerOrderId, action, metadata, actorId);
    await this.refresh(tx, sellerOrderId, [order.buyerId, sellerId]);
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

  /** Báo hai bên tải lại đơn qua socket; mỗi sự kiện một người nhận và chỉ gửi mã đơn con. */
  async refresh(tx: DbClient, sellerOrderId: string, userIds: string[]) {
    for (const userId of userIds)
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
