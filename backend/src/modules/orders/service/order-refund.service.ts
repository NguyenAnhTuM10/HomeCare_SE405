// Worker hoàn: giữ lượt bằng nextAttemptAt, gọi mạng ngoài transaction, thử lại cùng UUID.
import { Inject, Injectable } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { PAYMENT_PROVIDER, GatewayRefundRejectedError, type PaymentProvider } from '../../payments';
import { OrderHistoryService } from './order-history.service';
import { OrderLedger } from './order-ledger';
import { OrderRepository } from '../repository/order.repository';
import { assertReturnTransition } from '../domain/return.state';

@Injectable()
export class OrderRefundService {
  constructor(
    private readonly db: PrismaService,
    private readonly repo: OrderRepository,
    private readonly history: OrderHistoryService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}
  /** Admin thử lại khoản hoàn bị cổng từ chối; giữ nguyên mã yêu cầu nên cổng không chi hai lần. */
  async retry(sellerOrderId: string, adminId: string) {
    await this.db.$transaction(async (tx) => {
      const { orderId } = await this.repo.lock(sellerOrderId, tx);
      const failed = await tx.orderRefund.findMany({
        where: {
          status: 'FAILED',
          payment: { orderId },
          OR: [{ sellerOrderId }, { sellerOrderId: null }],
        },
      });
      if (!failed.length)
        throw AppException.conflict('ORDER_INVALID_TRANSITION', 'Đơn không có khoản hoàn bị lỗi');
      for (const { id, amount } of failed) {
        await tx.orderRefund.update({
          where: { id },
          data: { status: 'PENDING', nextAttemptAt: new Date() },
        });
        await this.history.event(
          tx,
          id,
          'orders.refund_retried',
          { sellerOrderId, amount },
          adminId,
          'order_refund',
        );
      }
    });
  }

  async process(id: string, now: Date) {
    const lease = new Date(now.getTime() + 300000);
    const claimed = await this.db.orderRefund.updateMany({
      where: {
        id,
        status: 'PENDING',
        nextAttemptAt: { lte: now },
        payment: { provider: this.provider.name, status: 'SUCCEEDED' },
      },
      data: { nextAttemptAt: lease },
    });
    if (!claimed.count) return;
    const r = await this.db.orderRefund.findUniqueOrThrow({
      where: { id },
      include: { payment: true },
    });
    const p = r.payment;
    if (!p.providerTxnNo) return;
    let reference: string | null;
    try {
      reference = await this.provider.refund({
        refundId: id,
        txnRef: p.txnRef,
        providerTxnNo: p.providerTxnNo,
        amount: r.amount,
        paidAmount: p.amount,
        transactionDate: p.createdAt,
        createBy: 'HomeCare',
      });
    } catch (error) {
      // Không có lời từ chối đã ký thì khoản hoàn vẫn PENDING vì cổng có thể đã chi.
      if (!(error instanceof GatewayRefundRejectedError)) return;
      reference = null;
    }
    await this.db.$transaction(async (tx) => {
      const paymentId = p.id;
      await tx.$queryRaw`SELECT id FROM order_payments WHERE id=${paymentId}::uuid FOR UPDATE`;
      const status = reference === null ? 'FAILED' : 'SUCCEEDED';
      const changed = await tx.orderRefund.updateMany({
        where: { id, status: 'PENDING', nextAttemptAt: lease },
        data: {
          status,
          providerRefundRef: reference,
          succeededAt: reference === null ? null : new Date(),
        },
      });
      if (!changed.count) return;
      await this.history.event(
        tx,
        id,
        reference === null ? 'orders.refund_failed' : 'orders.refunded',
        { paymentId, amount: r.amount },
        undefined,
        'order_refund',
      );
      if (reference === null) return;
      const ledger = new OrderLedger(paymentId, r.sellerOrderId, 'payout');
      ledger.post('REFUND_PAYABLE', 'GATEWAY', r.amount);
      await ledger.save(tx);
      const paidBack = await tx.orderRefund.aggregate({
        where: { paymentId, status: 'SUCCEEDED' },
        _sum: { amount: true },
      });
      if (paidBack._sum.amount === p.amount)
        await tx.orderPayment.update({ where: { id: paymentId }, data: { status: 'REFUNDED' } });
      const { buyerId } = await tx.order.findUniqueOrThrow({ where: { id: p.orderId } });
      await this.history.notify(
        tx,
        buyerId,
        'order.refunded',
        { orderId: p.orderId, amount: r.amount },
        r.sellerOrderId ?? p.orderId,
      );
      if (r.sellerOrderId) await this.completeReturn(r.sellerOrderId, tx);
    });
  }
  private async completeReturn(id: string, tx: DbClient) {
    const group = await this.repo.lock(id, tx);
    if (!group.returnRequest) return;
    assertReturnTransition(group.returnRequest.status, 'REFUNDED');
    await tx.returnRequest.update({ where: { sellerOrderId: id }, data: { status: 'REFUNDED' } });
    await this.history.record(tx, group, 'orders.return_refunded', undefined, 'REFUNDED');
  }
}
