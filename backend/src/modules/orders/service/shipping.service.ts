/** Service giao hàng: bàn giao, đẩy chặng, xác nhận đã nhận và đánh giá. */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { OrderReviewInput, ShipmentEventView } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { ShipmentStage } from '../../../generated/prisma/client';
import { isHeld, isPayoutDue, reportDeadline } from '../domain/report-window';
import { assertSellerOrderTransition } from '../domain/seller-order.state';
import { eventView } from '../mapper/fulfilment.mapper';
import { itemTitles, sellerOrderView } from '../mapper/order.mapper';
import { ShopStatsService } from '../ports';
import { FulfilmentRepository } from '../repository/fulfilment.repository';
import { OrderRepository } from '../repository/order.repository';
import {
  FulfilmentService,
  HOUR,
  type OrderContext,
  requireBuyer,
  requireSeller,
} from './fulfilment.service';
import { OrderHistoryService } from './order-history.service';
import { OrderMoneyService } from './order-money.service';

const nextStage: Record<ShipmentStage, ShipmentStage | null> = {
  DELIVERED: null,
  RETURNED: null,
  PICKED_UP: 'IN_TRANSIT',
  IN_TRANSIT: 'DELIVERED',
  RETURNING: 'RETURNED',
} as const;
export const LEG_MS = 2 * HOUR;
const invalid = () =>
  AppException.conflict('ORDER_INVALID_TRANSITION', 'Đơn không ở chặng phù hợp');

@Injectable()
export class ShippingService {
  constructor(
    private readonly flow: FulfilmentService,
    private readonly orders: OrderRepository,
    private readonly fulfilment: FulfilmentRepository,
    private readonly history: OrderHistoryService,
    private readonly audit: AuditService,
    private readonly money: OrderMoneyService,
    private readonly stats: ShopStatsService,
  ) {}

  async handover(userId: string, id: string) {
    return this.flow.locked(id, async (ctx) => {
      const { tx, row } = ctx;
      requireSeller(row, userId);
      assertSellerOrderTransition(row.status, 'SHIPPING');
      const trackingNo = 'HC' + randomUUID().replaceAll('-', '').toUpperCase();
      await this.orders.updateGroup(id, { status: 'SHIPPING', trackingNo }, tx);
      await this.flow.record(ctx, userId, 'HANDOVER', 'SHIPPING');
      return this.view(id, 'SELLER', tx);
    });
  }

  async track(userId: string, id: string): Promise<ShipmentEventView[]> {
    const events = await this.orders.findShipmentEvents(id, userId);
    if (!events) throw AppException.notFound();
    return events.map(eventView);
  }

  private async view(id: string, role: 'SELLER' | 'ADMIN', tx: DbClient) {
    return sellerOrderView(await this.orders.getSale(id, tx), role);
  }

  // Worker kiểm lại mốc dưới khóa để hai tiến trình không đẩy liền hai chặng.
  advance(id: string, now: Date, adminId?: string) {
    return this.flow.locked(id, async (ctx) => {
      const { tx, row } = ctx;
      const last = await this.fulfilment.findLastEvent(id, tx);
      const stage = last ? nextStage[last.stage] : 'PICKED_UP';
      if (!stage || !this.canAdvance(row, stage)) {
        if (adminId) throw invalid();
        return null;
      }
      if (!adminId && !(await this.isStageDue(id, last?.createdAt, now, tx))) return null;
      const at = adminId ? ctx.now : now;
      await this.fulfilment.addEvent(id, stage, at, tx);
      if (stage === 'DELIVERED') await this.deliver({ ...ctx, now: at });
      const status = stage === 'DELIVERED' ? 'DELIVERED' : row.status;
      await this.flow.record({ ...ctx, now: at }, adminId ?? null, stage, status);
      if (!adminId) return null;
      await this.audit.record(
        {
          actorId: adminId,
          actorRole: 'ADMIN',
          action: 'DEMO_ADVANCE',
          entityType: 'seller_order',
          entityId: id,
          metadata: { stage },
        },
        tx,
      );
      return this.view(id, 'ADMIN', tx);
    });
  }

  private canAdvance(row: OrderContext['row'], stage: ShipmentStage) {
    if (stage === 'RETURNED')
      return row.status === 'DELIVERED' && row.returnRequest?.status === 'RETURNING';
    return row.status === 'SHIPPING';
  }

  /** Mỗi chặng cách nhau LEG_MS; chặng đầu tính từ lúc người bán bàn giao. */
  private async isStageDue(id: string, last: Date | undefined, now: Date, tx: DbClient) {
    const previous = last ?? (await this.fulfilment.handedOverAt(id, tx));
    return !!previous && +now - +previous >= LEG_MS;
  }

  private async deliver({ tx, row, now }: OrderContext) {
    assertSellerOrderTransition(row.status, 'DELIVERED');
    const reportUntil = reportDeadline(row.channel, now);
    await this.orders.updateGroup(
      row.id,
      { status: 'DELIVERED', deliveredAt: now, reportUntil },
      tx,
    );
    const delivered = { orderId: row.orderId, title: itemTitles(row.orderItems) };
    await this.history.notify(tx, row.order.buyerId, 'order.delivered', delivered, row.id);
  }

  confirm(userId: string, id: string) {
    return this.flow.locked(id, async ({ row, tx }) => {
      requireBuyer(row, userId);
      // Bấm lại hoặc app thử lại sau khi mất mạng: đơn đã xong thì coi như thành công.
      if (row.status === 'COMPLETED') return;
      assertSellerOrderTransition(row.status, 'COMPLETED');
      if (isHeld(row)) throw AppException.conflict('ORDER_HELD', 'Đơn đang xử lý trả hàng');
      await this.money.release(id, tx);
    });
  }

  async releaseDue({ row, tx, now }: OrderContext) {
    if (!isPayoutDue(row, now)) return false;
    await this.money.release(row.id, tx);
    return true;
  }

  review(userId: string, id: string, input: OrderReviewInput) {
    return this.flow.locked(id, async (ctx) => {
      const { row, tx } = ctx;
      requireBuyer(row, userId);
      if (row.status !== 'COMPLETED') throw invalid();
      if (await this.fulfilment.findReview(id, tx))
        throw AppException.conflict('ORDER_REVIEW_EXISTS', 'Đơn đã được đánh giá');
      const { rating, comment } = input;
      await this.fulfilment.createReview({ sellerOrderId: id, rating, comment }, tx);
      if (row.channel === 'SHOP') {
        const products = row.orderItems.flatMap((i) => (i.productId ? [i.productId] : []));
        await this.stats.addRating(row.sellerId, products, input.rating, tx);
      }
      await this.flow.record(ctx, userId, 'REVIEW');
    });
  }
}
