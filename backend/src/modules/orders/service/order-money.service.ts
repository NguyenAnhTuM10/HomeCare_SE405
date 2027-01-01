/**
 * Service tiền của đơn con: giải ngân, khóa tiền khi có yêu cầu trả, và hoàn. Mọi hàm nhận `tx` của luồng gọi
 * và không gọi cổng thanh toán; OrderRefundService mới gọi cổng, ngoài giao dịch.
 */
import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { OrderLedger } from '../domain/ledger';
import { isHeld } from '../domain/report-window';
import { returnSplits, roundTrip, type SplitReason } from '../domain/return-split';
import { assertReturnTransition } from '../domain/return.state';
import { itemTitles } from '../mapper/order.mapper';
import { CommissionRepository } from '../repository/commission.repository';
import { FulfilmentRepository } from '../repository/fulfilment.repository';
import { OrderLedgerRepository } from '../repository/order-ledger.repository';
import { OrderPaymentRepository } from '../repository/order-payment.repository';
import { OrderRepository, type LockedOrder } from '../repository/order.repository';
import { OrderHistoryService } from './order-history.service';
import { OrderStockService } from './order-stock.service';

export interface RefundPlan {
  reason: SplitReason;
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
    private readonly orders: OrderRepository,
    private readonly payments: OrderPaymentRepository,
    private readonly ledgers: OrderLedgerRepository,
    private readonly commissions: CommissionRepository,
    private readonly fulfilment: FulfilmentRepository,
    private readonly history: OrderHistoryService,
    private readonly stock: OrderStockService,
    private readonly config: AppConfig,
  ) {}

  /** Đơn hoàn tất: chia tiền HomeCare đang giữ cho người bán, người giới thiệu, sàn, quỹ bảo vệ và hãng giao. */
  async release(sellerOrderId: string, tx: DbClient): Promise<void> {
    const group = await this.lock(sellerOrderId, tx);
    if (group.status === 'COMPLETED') return;
    if (isHeld(group)) held();
    if (group.status !== 'DELIVERED' || group.orderRefund) invalid();
    const payment = await this.payments.getByOrder(group.orderId, tx);
    if (payment.status !== 'SUCCEEDED') invalid();
    const rewards = await this.commissions.findPending(sellerOrderId, tx);
    const rewarded = rewards.reduce((sum, { amount }) => sum + amount, 0);
    // Đồ cũ trích hoa hồng từ phí sàn; đồ mới thì tiền người bán đã trừ sẵn lúc đặt.
    const platform = group.platformFee - (group.channel === 'RESALE' ? rewarded : 0);
    if (platform + group.sellerNet + rewarded !== group.subtotal) invalid();
    const ledger = new OrderLedger(payment.id, sellerOrderId, 'release');
    for (const { id, amount, referrerId } of rewards)
      ledger.post('ESCROW', 'COMMISSION', amount, referrerId, id);
    ledger.post('ESCROW', 'SELLER', group.sellerNet, group.sellerId);
    ledger.post('ESCROW', 'PLATFORM', platform);
    ledger.post('ESCROW', 'FUND', group.protection);
    ledger.post('ESCROW', 'CARRIER', group.shipping);
    await this.ledgers.save(ledger.rows, tx);
    await this.commissions.makeAvailable(sellerOrderId, tx);
    await this.history.transition(tx, group, 'COMPLETED', 'orders.completed');
    // Chỉ đơn hoàn tất mới tính là đã bán; hủy và trả hàng không làm đẹp số của shop.
    if (group.channel === 'SHOP') await this.stock.recordSold(group.sellerId, group.orderItems, tx);
    await this.announcePayout(group, rewards, tx);
  }

  private async announcePayout(
    { id, sellerId, sellerNet }: LockedOrder,
    rewards: Awaited<ReturnType<CommissionRepository['findPending']>>,
    tx: DbClient,
  ) {
    const paidOut = { sellerOrderId: id, amount: sellerNet };
    await this.history.notify(tx, sellerId, 'order.paid_out', paidOut, id);
    for (const { referrerId, amount, orderItem } of rewards) {
      const earned = { amount, title: orderItem.title };
      await this.history.notify(tx, referrerId, 'order.commission_earned', earned, id);
    }
  }

  async holdForReturn(id: string, tx: DbClient): Promise<void> {
    const group = await this.lock(id, tx);
    if (group.status !== 'DELIVERED' || group.orderRefund) invalid();
    if (group.heldForReturn) return;
    if (!group.reportUntil || group.reportUntil <= (await this.orders.now(tx))) invalid();
    await this.orders.updateGroup(id, { heldForReturn: true }, tx);
    await this.history.record(tx, group, 'orders.money_held');
  }

  async resume(id: string, tx: DbClient): Promise<void> {
    const group = await this.lock(id, tx);
    if (!group.heldForReturn) return;
    const rejected = group.returnRequest?.status === 'REJECTED';
    if (group.status !== 'DELIVERED' || group.orderRefund || !rejected) invalid();
    await this.orders.updateGroup(id, { heldForReturn: false }, tx);
    await this.history.record(tx, group, 'orders.money_resumed');
  }

  /** Hủy trước khi giao hoặc hàng trả đã về: lập khoản hoàn, chia phí theo lý do và trả hàng về kho. */
  async refund(sellerOrderId: string, plan: RefundPlan, tx: DbClient): Promise<void> {
    const group = await this.lock(sellerOrderId, tx);
    if (group.orderRefund || group.status === 'RETURNED' || group.status === 'CANCELLED') return;
    assertRefundable(group, plan.reason);
    // Khóa khoản thu trước khi cộng các khoản đã giữ chỗ, kể cả khi hai đơn con hoàn cùng lúc.
    const payment = await this.payments.lockByOrder(group.orderId, tx);
    if (!payment || payment.status !== 'SUCCEEDED') invalid();
    const ledger = new OrderLedger(payment.id, sellerOrderId, 'refund');
    const amount = await this.splitReturn(group, plan.reason, ledger, tx);
    if (amount > 0) {
      await this.queueRefund(payment.id, sellerOrderId, amount, plan.reason, tx);
      ledger.post('ESCROW', 'REFUND_PAYABLE', amount);
    } else {
      // Đổi ý khi giá món không đủ phí về: không tạo lệnh 0 đồng.
      assertReturnTransition('REFUNDING', 'REFUNDED');
      await this.fulfilment.updateReturn(sellerOrderId, { status: 'REFUNDED' }, tx);
    }
    await this.ledgers.save(ledger.rows, tx);
    const charged = ledger.rows.find(({ debit }) => debit === 'SELLER');
    if (charged) {
      const cost = { sellerOrderId, title: itemTitles(group.orderItems), amount: charged.amount };
      await this.history.notify(tx, group.sellerId, 'order.return_charged', cost, sellerOrderId);
    }
    await this.returnStock(group, plan, tx);
    await this.commissions.cancelOfSellerOrder(sellerOrderId, tx);
    await this.orders.updateGroup(sellerOrderId, { heldForReturn: false }, tx);
    if (plan.reason === 'CANCEL')
      await this.history.transition(tx, group, 'CANCELLED', 'orders.cancelled');
    else await this.history.transition(tx, group, 'RETURNED', 'orders.returned');
    if (!amount) {
      const returned = { ...group, status: 'RETURNED' as const };
      await this.history.record(tx, returned, 'orders.return_refunded', undefined, 'REFUNDED');
    }
  }

  /** Giữ chỗ một khoản hoàn để worker trả sau (vào Ví hoặc qua cổng, chốt ngay lúc này); tổng các khoản không bao giờ vượt số đã thu. */
  async queueRefund(
    paymentId: string,
    sellerOrderId: string | null,
    amount: number,
    reason: string,
    tx: DbClient,
  ) {
    const payment = await this.payments.get(paymentId, tx);
    const reserved = await this.payments.refundTotal(paymentId, tx);
    if (reserved + amount > payment.amount) invalid();
    const refund = { paymentId, sellerOrderId, amount, reason };
    const row = await this.payments.createRefund(
      {
        ...refund,
        toWallet: this.config.get('REFUND_TO_WALLET'),
        status: 'PENDING',
        nextAttemptAt: new Date(),
      },
      tx,
    );
    await this.history.event(
      tx,
      row.id,
      'orders.refund_pending',
      refund,
      undefined,
      'order_refund',
    );
  }

  private async lock(id: string, tx: DbClient) {
    const group = await this.orders.lock(id, tx);
    if (!group) throw AppException.notFound();
    return group;
  }

  private async returnStock(group: LockedOrder, { reason, restock }: RefundPlan, tx: DbClient) {
    const hadStock = await this.fulfilment.releaseSold(group.id, tx);
    if (!hadStock || (!restock && group.channel !== 'RESALE')) return;
    const why = reason === 'CANCEL' ? 'CANCELLED' : 'RETURNED';
    await this.stock.giveBack(group.orderItems, why, tx);
  }

  /** Chọn luật theo lý do rồi ghi bút toán của luật đó; trả về số tiền hoàn cho người mua. */
  private async splitReturn(
    order: LockedOrder,
    reason: SplitReason,
    ledger: OrderLedger,
    tx: DbClient,
  ) {
    // Quỹ bảo vệ chỉ đỡ phí của đồ cũ hỏng khi giao; đọc phần dư dưới khóa nên phải làm trước, trong giao dịch.
    const usesFund = reason === 'DAMAGED_IN_TRANSIT' && order.channel === 'RESALE';
    const fund = usesFund ? Math.max(0, await this.ledgers.lockFund(tx)) : 0;
    const { refund, postings } = returnSplits[reason](order, Math.min(roundTrip(order), fund));
    ledger.postAll(postings);
    return refund;
  }
}

/** Hủy chỉ khi chưa giao; trả hàng chỉ khi hàng đã về và đúng lý do của yêu cầu đang xử lý. */
function assertRefundable(group: LockedOrder, reason: SplitReason) {
  if (reason === 'CANCEL') {
    if (group.status !== 'AWAITING_PICKUP') invalid();
    return;
  }
  const request = group.returnRequest;
  if (group.status !== 'DELIVERED' || !group.heldForReturn) invalid();
  if (request?.status !== 'REFUNDING' || request.reason !== reason) invalid();
}
