// Đích thu tiền chợ: ba nguồn xác nhận, hủy và hết hạn gặp nhau dưới khóa khoản thu.
import { Injectable } from '@nestjs/common';
import type {
  FinalStatus,
  GatewayResult,
  OrderCandidate,
  OrderPaymentTarget,
} from '../../payments';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { AppException } from '../../../common/http/app.exception';
import type { OrderPayment } from '../../../generated/prisma/client';
import { OrderStockService } from './order-stock.service';
import { OrderMoneyService } from './order-money.service';
import { OrderRepository } from '../repository/order.repository';
import { OrderHistoryService } from './order-history.service';
import { OrderLedger } from './order-ledger';
import { itemTitles } from './order-view';

@Injectable()
export class OrderPaymentService implements OrderPaymentTarget {
  constructor(
    private readonly db: PrismaService,
    private readonly stock: OrderStockService,
    private readonly money: OrderMoneyService,
    private readonly repo: OrderRepository,
    private readonly history: OrderHistoryService,
  ) {}
  async lock(txnRef: string, provider: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM order_payments WHERE txn_ref=${txnRef} AND provider=${provider} FOR UPDATE`;
    return tx.orderPayment.findFirst({ where: { txnRef, provider } });
  }
  async lockOrder(orderId: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM order_payments WHERE order_id=${orderId}::uuid FOR UPDATE`;
    return tx.orderPayment.findUnique({ where: { orderId }, include: { order: true } });
  }

  async apply(id: string, result: GatewayResult, status: FinalStatus, tx: DbClient) {
    const p = await tx.orderPayment.findUniqueOrThrow({ where: { id }, include: { order: true } });
    const now = await this.repo.now(tx);
    if (status !== 'SUCCEEDED') {
      await this.close(p, status, tx);
      return;
    }
    // Giờ sau khi chờ khóa mới quyết định quyền mua. Không chiếm lại tin đã nhả cho người khác.
    const late = p.status !== 'PENDING' || p.order.holdUntil <= now || p.expiresAt <= now;
    if (p.status === 'PENDING') await this.finishGroups(p.orderId, !late, tx);
    await tx.orderPayment.update({
      where: { id },
      data: { status, providerTxnNo: result.providerTxnNo, paidAt: now },
    });
    const ledger = new OrderLedger(id, null, 'collection');
    ledger.post('GATEWAY', 'ESCROW', p.amount);
    if (late) {
      ledger.post('ESCROW', 'REFUND_PAYABLE', p.amount);
      await this.money.queueRefund(id, null, p.amount, 'LATE_PAYMENT', tx);
    }
    await ledger.save(tx);
    await this.history.event(
      tx,
      id,
      'orders.paid',
      { orderId: p.orderId, amount: p.amount, late: Number(late) },
      undefined,
      'order_payment',
    );
  }

  async cancel(orderId: string, id: string, buyerId: string) {
    // Trước khi thu, hủy cả giỏ vì URL có một số tiền cố định.
    const paid = await this.db.$transaction(async (tx) => {
      const payment = await this.lockOrder(orderId, tx);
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
  async close(
    p: OrderPayment,
    status: 'CANCELLED' | 'FAILED' | 'EXPIRED',
    tx: DbClient,
    actorId?: string,
  ) {
    await this.finishGroups(p.orderId, false, tx, actorId);
    await tx.orderPayment.update({ where: { id: p.id }, data: { status } });
    await this.history.event(
      tx,
      p.id,
      'orders.payment_closed',
      { orderId: p.orderId, status },
      actorId,
      'order_payment',
    );
  }
  private async finishGroups(orderId: string, paid: boolean, tx: DbClient, actorId?: string) {
    await tx.$queryRaw`SELECT id FROM seller_orders WHERE order_id=${orderId}::uuid ORDER BY id FOR UPDATE`;
    const groups = await tx.sellerOrder.findMany({
      where: { orderId },
      include: { orderItems: true },
    });
    await this.stock.finish(orderId, paid, tx);
    await tx.commission.updateMany({
      where: { orderItem: { sellerOrder: { orderId } }, status: 'RESERVED' },
      data: { status: paid ? 'PENDING' : 'CANCELLED' },
    });
    for (const group of groups) {
      await this.history.transition(
        tx,
        group,
        paid ? 'AWAITING_PICKUP' : 'CANCELLED',
        paid ? 'orders.awaiting_pickup' : 'orders.cancelled',
        actorId,
      );
      if (paid)
        await this.history.notify(
          tx,
          group.sellerId,
          'order.sold',
          { sellerOrderId: group.id, title: itemTitles(group.orderItems) },
          group.id,
        );
    }
  }

  // Cùng nhịp QueryDR với thanh toán dịch vụ. Chỉ giữ quyền hỏi, không khóa khi gọi mạng.
  async candidates(provider: string, now: Date): Promise<OrderCandidate[]> {
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const rows = await this.db.orderPayment.findMany({
      where: {
        provider,
        status: { in: ['PENDING', 'EXPIRED', 'CANCELLED', 'FAILED'] },
        createdAt: { gte: ago(86400000), lte: ago(60000) },
        OR: [
          { lastQueriedAt: null },
          { lastQueriedAt: { lte: ago(3600000) } },
          { createdAt: { gt: ago(3600000) }, lastQueriedAt: { lte: ago(300000) } },
        ],
      },
      select: { id: true, txnRef: true, providerTxnNo: true, lastQueriedAt: true, createdAt: true },
      orderBy: [{ lastQueriedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      take: 50,
    });
    return rows.map((row) => ({ ...row, order: true }));
  }
  async claim(row: OrderCandidate, provider: string) {
    const result = await this.db.orderPayment.updateMany({
      where: {
        id: row.id,
        provider,
        lastQueriedAt: row.lastQueriedAt,
        status: { in: ['PENDING', 'EXPIRED', 'CANCELLED', 'FAILED'] },
      },
      data: { lastQueriedAt: new Date() },
    });
    return result.count === 1;
  }
}
