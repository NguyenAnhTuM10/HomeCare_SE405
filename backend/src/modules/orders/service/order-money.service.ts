// Dịch vụ tiền nhận tx của giao nhận, trả hàng hoặc worker. Không gọi cổng trong giao dịch.
import { Injectable } from '@nestjs/common';
import type { ReturnReason } from '@homecare/shared';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { AppException } from '../../../common/http/app.exception';
import type { SellerOrder } from '../../../generated/prisma/client';
import { OrderRepository } from '../repository/order.repository';
import { OrderHistoryService } from './order-history.service';
import { OrderStockService } from './order-stock.service';
import { OrderLedger, fundCoverage } from './order-ledger';
import { assertReturnTransition } from '../domain/return.state';

export interface RefundPlan {
  reason: ReturnReason | 'CANCEL';
  restock: boolean;
}

function invalid(): never {
  throw AppException.conflict('ORDER_INVALID_TRANSITION', 'Không thể xử lý tiền ở trạng thái này');
}
function held(): never {
  throw AppException.conflict('ORDER_HELD', 'Tiền đang bị khóa để xử lý trả hàng');
}

@Injectable()
export class OrderMoneyService {
  constructor(
    private readonly repo: OrderRepository,
    private readonly history: OrderHistoryService,
    private readonly stock: OrderStockService,
  ) {}

  async release(sellerOrderId: string, tx: DbClient): Promise<void> {
    const group = await this.repo.lock(sellerOrderId, tx);
    if (group.status === 'COMPLETED') return;
    if (group.heldForReturn || (group.returnRequest && group.returnRequest.status !== 'REJECTED'))
      held();
    if (group.status !== 'DELIVERED' || group.orderRefund) invalid();
    const payment = await tx.orderPayment.findUniqueOrThrow({ where: { orderId: group.orderId } });
    if (payment.status !== 'SUCCEEDED') invalid();
    const rewards = await tx.commission.findMany({
      where: { orderItem: { sellerOrderId }, status: 'PENDING' },
      include: { orderItem: { select: { title: true } } },
    });
    const ledger = new OrderLedger(payment.id, sellerOrderId, 'release');
    let platform = group.platformFee;
    for (const reward of rewards) {
      if (group.channel === 'RESALE') platform -= reward.amount;
      ledger.post('ESCROW', 'COMMISSION', reward.amount, reward.referrerId, reward.id);
    }
    ledger.post('ESCROW', 'SELLER', group.sellerNet, group.sellerId);
    ledger.post('ESCROW', 'PLATFORM', platform);
    ledger.post('ESCROW', 'FUND', group.protection);
    ledger.post('ESCROW', 'CARRIER', group.shipping);
    if (platform + group.sellerNet + rewards.reduce((n, r) => n + r.amount, 0) !== group.subtotal)
      invalid();
    await ledger.save(tx);
    await tx.commission.updateMany({
      where: { orderItem: { sellerOrderId }, status: 'PENDING' },
      data: { status: 'AVAILABLE' },
    });
    await this.history.transition(tx, group, 'COMPLETED', 'orders.completed');
    // Chỉ đơn hoàn tất mới tính là đã bán; hủy và trả hàng không làm đẹp số của shop.
    if (group.channel === 'SHOP') await this.stock.recordSold(group.sellerId, group.orderItems, tx);
    await this.history.notify(
      tx,
      group.sellerId,
      'order.paid_out',
      { sellerOrderId, amount: group.sellerNet },
      sellerOrderId,
    );
    for (const { referrerId, amount, orderItem } of rewards)
      await this.history.notify(
        tx,
        referrerId,
        'order.commission_earned',
        { amount, title: orderItem.title },
        sellerOrderId,
      );
  }

  async holdForReturn(id: string, tx: DbClient): Promise<void> {
    const group = await this.repo.lock(id, tx);
    if (group.status !== 'DELIVERED' || group.orderRefund) invalid();
    if (group.heldForReturn) return;
    if (!group.reportUntil || group.reportUntil <= (await this.repo.now(tx))) invalid();
    await tx.sellerOrder.update({ where: { id }, data: { heldForReturn: true } });
    await this.history.record(tx, group, 'orders.money_held');
  }
  async resume(id: string, tx: DbClient): Promise<void> {
    const group = await this.repo.lock(id, tx);
    if (!group.heldForReturn) return;
    if (
      group.status !== 'DELIVERED' ||
      group.orderRefund ||
      group.returnRequest?.status !== 'REJECTED'
    )
      invalid();
    await tx.sellerOrder.update({ where: { id }, data: { heldForReturn: false } });
    await this.history.record(tx, group, 'orders.money_resumed');
  }

  async refund(sellerOrderId: string, plan: RefundPlan, tx: DbClient): Promise<void> {
    const group = await this.repo.lock(sellerOrderId, tx);
    if (group.orderRefund || group.status === 'RETURNED' || group.status === 'CANCELLED') return;
    const cancel = plan.reason === 'CANCEL';
    if (cancel) {
      if (group.status !== 'AWAITING_PICKUP') invalid();
    } else if (
      group.status !== 'DELIVERED' ||
      !group.heldForReturn ||
      group.returnRequest?.status !== 'REFUNDING' ||
      group.returnRequest.reason !== plan.reason
    )
      invalid();
    // Khóa khoản thu trước khi cộng các khoản đã giữ chỗ, kể cả khi hai đơn con hoàn cùng lúc.
    const orderId = group.orderId;
    await tx.$queryRaw`SELECT id FROM order_payments WHERE order_id=${orderId}::uuid FOR UPDATE`;
    const payment = await tx.orderPayment.findUniqueOrThrow({ where: { orderId } });
    if (payment.status !== 'SUCCEEDED') invalid();
    const ledger = new OrderLedger(payment.id, sellerOrderId, 'refund');
    const amount = await this.allocateReturn(group, plan, ledger, tx);
    if (amount > 0) {
      await this.queueRefund(payment.id, sellerOrderId, amount, plan.reason, tx);
      ledger.post('ESCROW', 'REFUND_PAYABLE', amount);
    } else {
      // Đổi ý khi giá món không đủ phí về: không tạo lệnh 0 đồng.
      assertReturnTransition('REFUNDING', 'REFUNDED');
      await tx.returnRequest.update({ where: { sellerOrderId }, data: { status: 'REFUNDED' } });
    }
    await ledger.save(tx);
    await this.closeReservations(group, plan, tx);
    await tx.commission.updateMany({
      where: { orderItem: { sellerOrderId } },
      data: { status: 'CANCELLED' },
    });
    await tx.sellerOrder.update({ where: { id: sellerOrderId }, data: { heldForReturn: false } });
    await this.history.transition(
      tx,
      group,
      cancel ? 'CANCELLED' : 'RETURNED',
      cancel ? 'orders.cancelled' : 'orders.returned',
    );
    if (!amount)
      await this.history.record(
        tx,
        { id: sellerOrderId, status: 'RETURNED' },
        'orders.return_refunded',
        undefined,
        'REFUNDED',
      );
  }

  private async closeReservations(
    group: Awaited<ReturnType<OrderRepository['lock']>>,
    plan: RefundPlan,
    tx: DbClient,
  ) {
    const where = { orderItem: { sellerOrderId: group.id }, status: 'CONSUMED' as const };
    const { count } = await tx.reservation.updateMany({ where, data: { status: 'RELEASED' } });
    if (count && (plan.restock || group.channel === 'RESALE'))
      await this.stock.giveBack(
        group.orderItems,
        plan.reason === 'CANCEL' ? 'CANCELLED' : 'RETURNED',
        tx,
      );
  }

  async queueRefund(
    paymentId: string,
    sellerOrderId: string | null,
    amount: number,
    reason: string,
    tx: DbClient,
  ) {
    const payment = await tx.orderPayment.findUniqueOrThrow({ where: { id: paymentId } });
    const reserved = await tx.orderRefund.aggregate({
      where: { paymentId },
      _sum: { amount: true },
    });
    if ((reserved._sum.amount ?? 0) + amount > payment.amount) invalid();
    const row = await tx.orderRefund.create({
      data: {
        paymentId,
        sellerOrderId,
        amount,
        reason,
        status: 'PENDING',
        nextAttemptAt: new Date(),
      },
    });
    await this.history.event(
      tx,
      row.id,
      'orders.refund_pending',
      { paymentId, sellerOrderId, amount, reason },
      undefined,
      'order_refund',
    );
  }

  private async allocateReturn(
    g: SellerOrder,
    { reason }: RefundPlan,
    ledger: OrderLedger,
    tx: DbClient,
  ) {
    if (reason === 'CANCEL') return g.total;
    if (reason === 'CHANGE_OF_MIND') {
      const back = Math.min(g.subtotal, g.shipping);
      ledger.post('ESCROW', 'CARRIER', g.shipping + back);
      ledger.post('ESCROW', 'FUND', g.protection);
      return g.subtotal - back;
    }
    const cost = g.shipping * 2;
    if (reason === 'DAMAGED_IN_TRANSIT') {
      // Hãng đền giá hàng cho người bán. Quỹ chỉ chịu phí vận chuyển đồ cũ trong phạm vi còn dư.
      ledger.post('CARRIER_RECEIVABLE', 'SELLER', g.subtotal, g.sellerId);
      const covered = g.channel === 'RESALE' ? await fundCoverage(tx, cost) : 0;
      ledger.post('FUND', 'CARRIER', covered);
      ledger.post('PLATFORM_EXPENSE', 'CARRIER', cost - covered);
    } else {
      // Không giới hạn theo số dư: người bán có thể âm và bù bằng lần bán tiếp theo.
      ledger.post('SELLER', 'CARRIER', cost, g.sellerId);
    }
    return g.total;
  }
}
