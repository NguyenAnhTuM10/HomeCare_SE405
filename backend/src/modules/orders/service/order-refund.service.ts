/**
 * Worker hoàn tiền đơn hàng. Khoản vào Ví xong trong một giao dịch; khoản qua cổng giữ lượt bằng nextAttemptAt,
 * gọi cổng ngoài giao dịch và thử lại cùng mã yêu cầu.
 */
import { Inject, Injectable } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { GatewayRefundRejectedError, PAYMENT_PROVIDER, type PaymentProvider } from '../../payments';
import { OrderLedger } from '../domain/ledger';
import { assertReturnTransition } from '../domain/return.state';
import { FulfilmentRepository } from '../repository/fulfilment.repository';
import { OrderLedgerRepository } from '../repository/order-ledger.repository';
import { OrderPaymentRepository } from '../repository/order-payment.repository';
import { OrderRepository } from '../repository/order.repository';
import { WalletLedgerService } from '../../wallet';
import { itemTitles } from '../mapper/order.mapper';
import { OrderHistoryService } from './order-history.service';

const LEASE_MS = 5 * 60_000;
type ClaimedRefund = NonNullable<Awaited<ReturnType<OrderPaymentRepository['claimRefund']>>>;

@Injectable()
export class OrderRefundService {
  constructor(
    private readonly db: PrismaService,
    private readonly orders: OrderRepository,
    private readonly payments: OrderPaymentRepository,
    private readonly ledgers: OrderLedgerRepository,
    private readonly fulfilment: FulfilmentRepository,
    private readonly history: OrderHistoryService,
    private readonly wallet: WalletLedgerService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  /** Admin thử lại khoản hoàn bị cổng từ chối; giữ nguyên mã yêu cầu nên cổng không chi hai lần. */
  async retry(sellerOrderId: string, adminId: string) {
    await this.db.$transaction(async (tx) => {
      const group = await this.orders.lock(sellerOrderId, tx);
      if (!group) throw AppException.notFound();
      const failed = await this.payments.findFailedRefunds(group.orderId, sellerOrderId, tx);
      if (!failed.length)
        throw AppException.conflict('ORDER_INVALID_TRANSITION', 'Đơn không có khoản hoàn bị lỗi');
      for (const { id, amount } of failed) {
        await this.payments.requeueRefund(id, tx);
        const retried = { sellerOrderId, amount };
        await this.history.event(tx, id, 'orders.refund_retried', retried, adminId, 'order_refund');
      }
    });
  }

  async process(id: string, now: Date) {
    const lease = new Date(now.getTime() + LEASE_MS);
    const refund = await this.payments.claimRefund(id, this.provider.name, now, lease);
    if (refund?.toWallet) return this.settle(refund, lease, `wallet:${id}`);
    if (!refund?.payment.providerTxnNo) return;
    const answer = await this.askGateway(refund, refund.payment.providerTxnNo);
    if (answer) await this.settle(refund, lease, answer.reference);
  }

  /** `null`: cổng chưa trả lời rõ, khoản hoàn vẫn chờ vì cổng có thể đã chi. `reference` null: cổng từ chối. */
  private async askGateway({ id, amount, payment }: ClaimedRefund, providerTxnNo: string) {
    try {
      const reference = await this.provider.refund({
        refundId: id,
        txnRef: payment.txnRef,
        providerTxnNo,
        amount,
        paidAmount: payment.amount,
        transactionDate: payment.createdAt,
        createBy: 'HomeCare',
      });
      return { reference };
    } catch (error) {
      return error instanceof GatewayRefundRejectedError ? { reference: null } : null;
    }
  }

  private async settle(refund: ClaimedRefund, lease: Date, reference: string | null) {
    const { id, amount, sellerOrderId, paymentId, payment, toWallet } = refund;
    await this.db.$transaction(async (tx) => {
      await this.payments.lock(paymentId, tx);
      if (!(await this.payments.finishRefund(id, lease, reference, tx))) return;
      const action = reference === null ? 'orders.refund_failed' : 'orders.refunded';
      const metadata = { paymentId, amount };
      await this.history.event(tx, id, action, metadata, undefined, 'order_refund');
      if (reference === null) return;
      const ledger = new OrderLedger(paymentId, sellerOrderId, 'payout');
      ledger.post('REFUND_PAYABLE', toWallet ? 'WALLET' : 'GATEWAY', amount);
      await this.ledgers.save(ledger.rows, tx);
      const paidBack = await this.payments.refundTotal(paymentId, tx, 'SUCCEEDED');
      if (paidBack === payment.amount)
        await this.payments.update(paymentId, { status: 'REFUNDED' }, tx);
      const { orderId, order } = payment;
      if (toWallet) {
        const items = refund.sellerOrder && itemTitles(refund.sellerOrder.orderItems);
        const title = items ? `Hoàn tiền ${items}` : 'Hoàn tiền đơn hàng';
        await this.wallet.creditRefund({ refundId: id, ownerId: order.buyerId, amount, title }, tx);
      }
      const destination = toWallet ? 'WALLET' : 'GATEWAY';
      const notice = { orderId, amount, destination } as const;
      const about = sellerOrderId ?? orderId;
      await this.history.notify(tx, order.buyerId, 'order.refunded', notice, about);
      if (sellerOrderId) await this.completeReturn(sellerOrderId, tx);
    });
  }

  private async completeReturn(id: string, tx: DbClient) {
    const group = await this.orders.lock(id, tx);
    if (!group?.returnRequest) return;
    assertReturnTransition(group.returnRequest.status, 'REFUNDED');
    await this.fulfilment.updateReturn(id, { status: 'REFUNDED' }, tx);
    await this.history.record(tx, group, 'orders.return_refunded', undefined, 'REFUNDED');
  }
}
