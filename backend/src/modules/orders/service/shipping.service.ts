// Service giao hàng, xác nhận và đánh giá sau khi nhận.
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { OrderReviewInput, ShipmentEventView } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { ShipmentStage, ShipmentEvent } from '../../../generated/prisma/client';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { assertSellerOrderTransition } from '../domain/seller-order.state';
import {
  FulfilmentService,
  HOUR,
  type OrderContext,
  requireBuyer,
  requireSeller,
} from './fulfilment.service';
import { eventView } from './fulfilment-view';
import { itemTitles, saleInclude, sellerOrderView } from './order-view';
import { OrderMoneyService } from './order-money.service';
import { ShopStatsService } from '../ports';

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
    private readonly money: OrderMoneyService,
    private readonly stats: ShopStatsService,
  ) {}

  async handover(userId: string, id: string) {
    return this.flow.locked(id, async (ctx) => {
      const { tx, row } = ctx;
      requireSeller(row, userId);
      assertSellerOrderTransition(row.status, 'SHIPPING');
      await tx.sellerOrder.update({
        where: { id },
        data: {
          status: 'SHIPPING',
          trackingNo: 'HC' + randomUUID().replaceAll('-', '').toUpperCase(),
        },
      });
      await this.flow.record(ctx, userId, 'HANDOVER', 'SHIPPING');
      return this.view(id, 'SELLER', tx);
    });
  }

  async track(userId: string, id: string): Promise<ShipmentEventView[]> {
    const order = await this.flow.db.sellerOrder.findFirst({
      where: { id, OR: [{ sellerId: userId }, { order: { buyerId: userId } }] },
      select: { shipmentEvents: { orderBy: { stage: 'asc' } } },
    });
    if (!order) throw AppException.notFound();
    return order.shipmentEvents.map(eventView);
  }

  private async view(id: string, role: 'SELLER' | 'ADMIN', tx: DbClient) {
    const row = await tx.sellerOrder.findUniqueOrThrow({ where: { id }, include: saleInclude });
    return sellerOrderView(row, role);
  }

  // Worker kiểm lại mốc dưới khóa để hai tiến trình không đẩy liền hai chặng.
  advance(id: string, now: Date, adminId?: string) {
    return this.flow.locked(id, async (ctx) => {
      const { tx, row } = ctx;
      const last = await tx.shipmentEvent.findFirst({
        where: { sellerOrderId: id },
        orderBy: { stage: 'desc' },
      });
      const stage = last ? nextStage[last.stage] : 'PICKED_UP';
      if (!stage || !this.canAdvance(row, stage)) {
        if (adminId) throw invalid();
        return null;
      }
      if (!adminId && !(await this.due(tx, id, last, now))) return null;
      const at = adminId ? ctx.now : now;
      await tx.shipmentEvent.create({ data: { sellerOrderId: id, stage, createdAt: at } });
      if (stage === 'DELIVERED') await this.deliver({ ...ctx, now: at });
      const status = stage === 'DELIVERED' ? 'DELIVERED' : row.status;
      await this.flow.record({ ...ctx, now: at }, adminId ?? null, stage, status);
      if (!adminId) return null;
      await this.flow.audit.record(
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

  private async due(tx: DbClient, id: string, last: ShipmentEvent | null, now: Date) {
    const previous =
      last ??
      (await tx.orderStatusHistory.findFirst({
        where: { sellerOrderId: id, action: 'HANDOVER' },
        orderBy: { createdAt: 'desc' },
      }));
    return !!previous && +now - +previous.createdAt >= LEG_MS;
  }

  private async deliver({ tx, row, now }: OrderContext) {
    assertSellerOrderTransition(row.status, 'DELIVERED');
    // Giờ Việt Nam không đổi giờ mùa hè, mỗi ngày đủ 24 giờ.
    const days = row.channel === 'RESALE' ? 3 : 7;
    const reportUntil = new Date(+now + days * 24 * HOUR);
    await tx.sellerOrder.update({
      where: { id: row.id },
      data: { status: 'DELIVERED', deliveredAt: now, reportUntil },
    });
    await this.flow.notify(tx, row.order.buyerId, 'order.delivered', row.id, {
      orderId: row.orderId,
      title: itemTitles(row.orderItems),
    });
  }

  confirm(userId: string, id: string) {
    return this.flow.locked(id, async ({ row, tx }) => {
      requireBuyer(row, userId);
      // Bấm lại hoặc app thử lại sau khi mất mạng: đơn đã xong thì coi như thành công.
      if (row.status === 'COMPLETED') return;
      assertSellerOrderTransition(row.status, 'COMPLETED');
      if (this.held(row)) throw AppException.conflict('ORDER_HELD', 'Đơn đang xử lý trả hàng');
      await this.money.release(id, tx);
    });
  }

  private held(row: OrderContext['row']) {
    return row.heldForReturn || (row.returnRequest && row.returnRequest.status !== 'REJECTED');
  }

  async releaseDue({ row, tx, now }: OrderContext) {
    if (row.status !== 'DELIVERED' || this.held(row) || !row.reportUntil || row.reportUntil > now)
      return false;
    assertSellerOrderTransition(row.status, 'COMPLETED');
    await this.money.release(row.id, tx);
    return true;
  }

  review(userId: string, id: string, input: OrderReviewInput) {
    return this.flow.locked(id, async (ctx) => {
      const { row, tx } = ctx;
      requireBuyer(row, userId);
      if (row.status !== 'COMPLETED') throw invalid();
      if (await tx.orderReview.findUnique({ where: { sellerOrderId: id } })) {
        throw AppException.conflict('ORDER_REVIEW_EXISTS', 'Đơn đã được đánh giá');
      }
      await tx.orderReview.create({
        data: { sellerOrderId: id, rating: input.rating, comment: input.comment },
      });
      if (row.channel === 'SHOP') {
        const products = row.orderItems.flatMap((i) => (i.productId ? [i.productId] : []));
        await this.stats.addRating(row.sellerId, products, input.rating, tx);
      }
      await this.flow.record(ctx, userId, 'REVIEW');
    });
  }
}
