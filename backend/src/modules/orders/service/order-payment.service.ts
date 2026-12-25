/** Đích thu tiền của chợ: ba nguồn xác nhận (IPN, trang quay về, đối soát), hủy và hết hạn gặp nhau dưới khóa khoản thu. */
import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type {
  FinalStatus,
  GatewayResult,
  OrderCandidate,
  OrderPaymentTarget,
} from '../../payments';
import { OrderLedger } from '../domain/ledger';
import { itemTitles } from '../mapper/order.mapper';
import { CommissionRepository } from '../repository/commission.repository';
import { OrderLedgerRepository } from '../repository/order-ledger.repository';
import { OrderPaymentRepository } from '../repository/order-payment.repository';
import { OrderRepository } from '../repository/order.repository';
import { OrderHistoryService } from './order-history.service';
import { OrderMoneyService } from './order-money.service';
import { OrderStockService } from './order-stock.service';

type LockedPayment = NonNullable<Awaited<ReturnType<OrderPaymentRepository['lockByOrder']>>>;

@Injectable()
export class OrderPaymentService implements OrderPaymentTarget {
  constructor(
    private readonly db: PrismaService,
    private readonly orders: OrderRepository,
    private readonly payments: OrderPaymentRepository,
    private readonly ledgers: OrderLedgerRepository,
    private readonly commissions: CommissionRepository,
    private readonly stock: OrderStockService,
    private readonly money: OrderMoneyService,
    private readonly history: OrderHistoryService,
  ) {}

  lock(txnRef: string, provider: string, tx: DbClient) {
    return this.payments.lockByTxnRef(txnRef, provider, tx);
  }

  async apply(id: string, result: GatewayResult, status: FinalStatus, tx: DbClient) {
    const payment = await this.payments.get(id, tx);
    const now = await this.orders.now(tx);
    if (status !== 'SUCCEEDED') {
      await this.close(payment, status, tx);
      return;
    }
    const { orderId, amount, order } = payment;
    const pending = payment.status === 'PENDING';
    // Giờ sau khi chờ khóa mới quyết định quyền mua. Không chiếm lại tin đã nhả cho người khác.
    const late = !pending || order.holdUntil <= now || payment.expiresAt <= now;
    if (pending) await this.finishGroups(payment, !late, tx);
    const { providerTxnNo } = result;
    await this.payments.update(id, { status, providerTxnNo, paidAt: now }, tx);
    const ledger = new OrderLedger(id, null, 'collection');
    ledger.post('GATEWAY', 'ESCROW', amount);
    if (late) {
      ledger.post('ESCROW', 'REFUND_PAYABLE', amount);
      await this.money.queueRefund(id, null, amount, 'LATE_PAYMENT', tx);
    }
    await this.ledgers.save(ledger.rows, tx);
    const paid = { orderId, amount, late: Number(late) };
    await this.history.event(tx, id, 'orders.paid', paid, undefined, 'order_payment');
  }

  async cancel(orderId: string, id: string, buyerId: string) {
    // Trước khi thu, hủy cả giỏ vì URL có một số tiền cố định.
    const paid = await this.db.$transaction(async (tx) => {
      const payment = await this.payments.lockByOrder(orderId, tx);
      if (!payment || payment.order.buyerId !== buyerId) throw AppException.notFound();
      if (payment.status === 'PENDING') await this.close(payment, 'CANCELLED', tx, buyerId);
      return payment.status === 'SUCCEEDED';
    });
    // Nếu đã thu thì chỉ hủy đơn con trước khi giao. Thả khóa khoản thu trước khi
    // khóa đơn con để giữ cùng thứ tự với luồng trả, kiểm lại trạng thái trong refund.
    if (paid)
      await this.db.$transaction((tx) =>
        this.money.refund(id, { reason: 'CANCEL', restock: true }, tx),
      );
  }

  /** `true` khi khoản thu còn chờ mà đã hết giờ giữ hàng, và vừa được đóng lại. */
  async expireIfDue(orderId: string, now: Date, tx: DbClient): Promise<boolean> {
    const payment = await this.payments.lockByOrder(orderId, tx);
    if (!payment || payment.status !== 'PENDING' || payment.order.holdUntil > now) return false;
    await this.close(payment, 'EXPIRED', tx);
    return true;
  }

  private async close(
    payment: LockedPayment,
    status: 'CANCELLED' | 'FAILED' | 'EXPIRED',
    tx: DbClient,
    actorId?: string,
  ) {
    const { id, orderId } = payment;
    await this.finishGroups(payment, false, tx, actorId);
    await this.payments.update(id, { status }, tx);
    const closed = { orderId, status };
    await this.history.event(tx, id, 'orders.payment_closed', closed, actorId, 'order_payment');
  }

  /** Mọi đơn con đi cùng một hướng: đã trả tiền thì chờ lấy hàng, không thì hủy và trả hàng về kho. */
  private async finishGroups(
    { orderId, order }: LockedPayment,
    paid: boolean,
    tx: DbClient,
    actorId?: string,
  ) {
    const groups = await this.orders.lockGroups(orderId, tx);
    await this.stock.finish(orderId, paid, tx);
    await this.commissions.settleReserved(orderId, paid ? 'PENDING' : 'CANCELLED', tx);
    for (const { orderItems, ...group } of groups) {
      const row = { ...group, order };
      if (!paid) {
        await this.history.transition(tx, row, 'CANCELLED', 'orders.cancelled', actorId);
        continue;
      }
      await this.history.transition(tx, row, 'AWAITING_PICKUP', 'orders.awaiting_pickup', actorId);
      const sold = { sellerOrderId: group.id, title: itemTitles(orderItems) };
      await this.history.notify(tx, group.sellerId, 'order.sold', sold, group.id);
    }
  }

  // Cùng nhịp QueryDR với thanh toán dịch vụ. Chỉ giữ quyền hỏi, không khóa khi gọi mạng.
  async candidates(provider: string, now: Date): Promise<OrderCandidate[]> {
    const rows = await this.payments.findToQuery(provider, now);
    return rows.map((row) => ({ ...row, order: true }));
  }

  claim(row: OrderCandidate, provider: string) {
    return this.payments.claimQuery(row.id, provider, row.lastQueriedAt);
  }
}
