/** Repository khoản thu và khoản hoàn của đơn hàng. Luôn khóa khoản thu trước khi đổi tiền của nó. */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { PaymentStatus, Prisma } from '../../../generated/prisma/client';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Cổng có thể báo đã thu muộn, nên khoản đã đóng vẫn được hỏi lại. */
const askable = { in: ['PENDING', 'EXPIRED', 'CANCELLED', 'FAILED'] } satisfies {
  in: PaymentStatus[];
};

@Injectable()
export class OrderPaymentRepository {
  constructor(private readonly db: PrismaService) {}

  // ---- Khóa rồi đọc ----
  async lockByTxnRef(txnRef: string, provider: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM order_payments WHERE txn_ref=${txnRef} AND provider=${provider} FOR UPDATE`;
    return tx.orderPayment.findFirst({ where: { txnRef, provider } });
  }

  async lockByOrder(orderId: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM order_payments WHERE order_id=${orderId}::uuid FOR UPDATE`;
    return tx.orderPayment.findUnique({ where: { orderId }, include: { order: true } });
  }

  async lock(id: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM order_payments WHERE id=${id}::uuid FOR UPDATE`;
  }

  // ---- Khoản thu ----
  get(id: string, tx: DbClient) {
    return tx.orderPayment.findUniqueOrThrow({ where: { id }, include: { order: true } });
  }

  getByOrder(orderId: string, tx: DbClient) {
    return tx.orderPayment.findUniqueOrThrow({ where: { orderId } });
  }

  /** Người mua và các món của một giỏ, để ghi nhận sở thích sau khi trả tiền. */
  async boughtItems(orderId: string) {
    const { buyerId, sellerOrders } = await this.db.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        buyerId: true,
        sellerOrders: {
          select: { orderItems: { select: { productId: true, listingId: true } } },
        },
      },
    });
    return { buyerId, items: sellerOrders.flatMap(({ orderItems }) => orderItems) };
  }

  async create(data: Prisma.OrderPaymentUncheckedCreateInput, tx: DbClient) {
    await tx.orderPayment.create({ data });
  }

  async update(id: string, data: Prisma.OrderPaymentUpdateInput, tx: DbClient) {
    await tx.orderPayment.update({ where: { id }, data });
  }

  /** Khoản cần hỏi lại cổng: trong 24 giờ; giờ đầu mỗi 5 phút, sau đó mỗi giờ. */
  findToQuery(provider: string, now: Date) {
    const ago = (ms: number) => new Date(now.getTime() - ms);
    return this.db.orderPayment.findMany({
      where: {
        provider,
        status: askable,
        createdAt: { gte: ago(24 * HOUR), lte: ago(MINUTE) },
        OR: [
          { lastQueriedAt: null },
          { lastQueriedAt: { lte: ago(HOUR) } },
          { createdAt: { gt: ago(HOUR) }, lastQueriedAt: { lte: ago(5 * MINUTE) } },
        ],
      },
      select: { id: true, txnRef: true, providerTxnNo: true, lastQueriedAt: true, createdAt: true },
      orderBy: [{ lastQueriedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      take: 50,
    });
  }

  /** `true` khi tiến trình này giành được lượt hỏi; so mốc cũ để hai worker không cùng hỏi. */
  async claimQuery(id: string, provider: string, lastQueriedAt: Date | null) {
    const { count } = await this.db.orderPayment.updateMany({
      where: { id, provider, lastQueriedAt, status: askable },
      data: { lastQueriedAt: new Date() },
    });
    return count === 1;
  }

  // ---- Khoản hoàn ----
  /** Tổng đã giữ chỗ để hoàn, kể cả khoản đang chờ, để không bao giờ hoàn quá số đã thu. */
  async refundTotal(paymentId: string, tx: DbClient, status?: 'SUCCEEDED') {
    const { _sum } = await tx.orderRefund.aggregate({
      where: { paymentId, status },
      _sum: { amount: true },
    });
    return _sum.amount ?? 0;
  }

  createRefund(data: Prisma.OrderRefundUncheckedCreateInput, tx: DbClient) {
    return tx.orderRefund.create({ data });
  }

  /** Khoản hoàn lỗi của đơn con, gồm cả khoản hoàn chung khi tiền về muộn. */
  findFailedRefunds(orderId: string, sellerOrderId: string, tx: DbClient) {
    return tx.orderRefund.findMany({
      where: {
        status: 'FAILED',
        payment: { orderId },
        OR: [{ sellerOrderId }, { sellerOrderId: null }],
      },
    });
  }

  async requeueRefund(id: string, tx: DbClient) {
    await tx.orderRefund.update({
      where: { id },
      data: { status: 'PENDING', nextAttemptAt: new Date() },
    });
  }

  /** Giữ lượt tới `lease` rồi mới gọi cổng ngoài giao dịch; `null` khi worker khác đang giữ. */
  async claimRefund(id: string, provider: string, now: Date, lease: Date) {
    const { count } = await this.db.orderRefund.updateMany({
      where: {
        id,
        status: 'PENDING',
        nextAttemptAt: { lte: now },
        // Hoàn vào Ví không gọi cổng nên không cần đúng cổng đang chạy.
        payment: { status: 'SUCCEEDED' },
        OR: [{ toWallet: true }, { payment: { provider } }],
      },
      data: { nextAttemptAt: lease },
    });
    if (!count) return null;
    return this.db.orderRefund.findUniqueOrThrow({
      where: { id },
      include: {
        payment: { include: { order: true } },
        sellerOrder: { select: { orderItems: { select: { title: true } } } },
      },
    });
  }

  /** Chỉ người còn giữ lượt mới ghi được kết quả; `reference` null là cổng từ chối. */
  async finishRefund(id: string, lease: Date, reference: string | null, tx: DbClient) {
    const { count } = await tx.orderRefund.updateMany({
      where: { id, status: 'PENDING', nextAttemptAt: lease },
      data: {
        status: reference === null ? 'FAILED' : 'SUCCEEDED',
        providerRefundRef: reference,
        succeededAt: reference === null ? null : new Date(),
      },
    });
    return count === 1;
  }

  findDueRefunds(now: Date, take: number) {
    return this.db.orderRefund.findMany({
      where: { status: 'PENDING', nextAttemptAt: { lte: now } },
      select: { id: true },
      orderBy: { nextAttemptAt: 'asc' },
      take,
    });
  }
}
