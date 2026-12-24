/** Service tua nhanh khi demo: chỉ dời một hạn, mọi kiểm tra nghiệp vụ vẫn do hàm xử lý hạn thực hiện. */
import { Injectable } from '@nestjs/common';
import type { OrderDeadline, AdvanceShipment } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { FulfilmentRepository } from '../repository/fulfilment.repository';
import { OrderRepository } from '../repository/order.repository';
import { FulfilmentService } from './fulfilment.service';
import { ShippingService } from './shipping.service';
import { HoldExpiryService } from './order-expiry.service';
import { ReturnService } from './return.service';

const invalid = () => AppException.conflict('ORDER_INVALID_TRANSITION', 'Đơn không còn hạn này');

@Injectable()
export class DemoService {
  constructor(
    private readonly config: AppConfig,
    private readonly db: PrismaService,
    private readonly orders: OrderRepository,
    private readonly fulfilment: FulfilmentRepository,
    private readonly audit: AuditService,
    private readonly flow: FulfilmentService,
    private readonly shipping: ShippingService,
    private readonly returns: ReturnService,
    private readonly holds: HoldExpiryService,
  ) {}

  async advance(userId: string, id: string, _input: AdvanceShipment) {
    if (!this.config.get('DEMO_TOOLS')) throw AppException.notFound();
    // Chưa bàn giao thì chặng kế tiếp là bàn giao: làm thay người bán để demo không phải đổi máy.
    const order = await this.orders.findGroup(id);
    if (!order) throw AppException.notFound();
    if (order.status === 'AWAITING_PICKUP') {
      const view = await this.shipping.handover(order.sellerId, id);
      await this.db.$transaction((tx) =>
        this.log(tx, userId, id, 'HANDOVER', new Date(), new Date()),
      );
      return { ...view, myRole: 'ADMIN' as const };
    }
    const view = await this.shipping.advance(id, new Date(), userId);
    if (!view) throw invalid();
    return view;
  }

  async accelerate(userId: string, id: string, { deadline }: OrderDeadline): Promise<void> {
    if (!this.config.get('DEMO_TOOLS')) throw AppException.notFound();
    if (deadline === 'PAYMENT') return this.expireCart(userId, id);
    await this.flow.locked(id, async (ctx) => {
      const { row, tx, now } = ctx;
      const previous = deadline === 'REPORT' ? row.reportUntil : row.returnRequest?.respondBy;
      if (!previous || previous <= now) throw invalid();
      if (deadline === 'REPORT') {
        await this.orders.updateGroup(id, { reportUntil: now }, tx);
        row.reportUntil = now;
        if (!(await this.shipping.releaseDue(ctx))) throw invalid();
      } else {
        if (!row.returnRequest) throw invalid();
        await this.fulfilment.updateReturn(id, { respondBy: now }, tx);
        row.returnRequest.respondBy = now;
        if (!(await this.returns.escalateDue(ctx))) throw invalid();
      }
      await this.log(tx, userId, id, deadline, previous, now);
    });
  }

  private async expireCart(userId: string, id: string) {
    // Trước thanh toán, hạn thuộc cả giỏ. Khóa cha trước như luồng thu tiền.
    await this.db.$transaction(async (tx) => {
      const child = await this.orders.findGroup(id, tx);
      if (!child) throw AppException.notFound();
      const { orderId } = child;
      const order = await this.orders.lockParent(orderId, tx);
      const now = await this.orders.now(tx);
      if (order.orderPayment?.status !== 'PENDING' || order.holdUntil <= now) throw invalid();
      await this.orders.setHoldUntil(orderId, now, tx);
      if (!(await this.holds.expireIfDue(orderId, now, tx))) throw invalid();
      await this.log(tx, userId, orderId, 'PAYMENT', order.holdUntil, now);
    });
  }

  private log(
    tx: DbClient,
    actorId: string,
    entityId: string,
    deadline: string,
    before: Date,
    now: Date,
  ) {
    return this.audit.record(
      {
        actorId,
        actorRole: 'ADMIN',
        entityId,
        entityType: deadline === 'PAYMENT' ? 'order' : 'seller_order',
        action: 'DEMO_ACCELERATE',
        metadata: { deadline, before: before.toISOString(), after: now.toISOString() },
      },
      tx,
    );
  }
}
