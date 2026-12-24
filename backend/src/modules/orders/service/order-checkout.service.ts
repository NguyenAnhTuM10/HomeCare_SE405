/** Service đặt hàng: khóa hàng, chốt giá, người nhận và hoa hồng tại thời điểm giữ, rồi tạo một khoản thu cho cả giỏ. */
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { OrderCheckout, OrderPreview, PurchaseOrder } from '@homecare/shared';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import { canonicalJson } from '../../../common/http/idempotency';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../../payments';
import { ProfileService } from '../../profile';
import {
  commissionOf,
  quoteGroups,
  sellerNetOf,
  type Attribution,
  type QuotedGroup,
  type QuotedLine,
} from '../domain/checkout-quote';
import { ReferralService } from '../ports';
import { CartRepository } from '../repository/cart.repository';
import { CommissionRepository } from '../repository/commission.repository';
import { OrderPaymentRepository } from '../repository/order-payment.repository';
import { OrderRepository } from '../repository/order.repository';
import { OrderHistoryService } from './order-history.service';
import { OrderStockService } from './order-stock.service';
import { OrderService } from './order.service';

const HOLD_MS = 15 * 60_000;
/** Cột tiền là số nguyên 32 bit. */
const MAX_TOTAL = 2_147_483_647;

/** Cổng kho chỉ có reserve. Xem trước đi cùng đường tính giá rồi hủy cả giao dịch bằng lỗi này. */
class PreviewReady extends Error {
  constructor(readonly value: OrderPreview) {
    super();
  }
}

function totalOf(groups: QuotedGroup[]) {
  const total = groups.reduce((sum, { view }) => sum + view.total, 0);
  if (total > MAX_TOTAL)
    throw AppException.conflict('ORDER_LIMIT', 'Tổng đơn vượt hạn mức thanh toán');
  return total;
}

@Injectable()
export class OrderCheckoutService {
  constructor(
    private readonly db: PrismaService,
    private readonly orders: OrderRepository,
    private readonly payments: OrderPaymentRepository,
    private readonly carts: CartRepository,
    private readonly commissions: CommissionRepository,
    private readonly queries: OrderService,
    private readonly stock: OrderStockService,
    private readonly profile: ProfileService,
    private readonly referrals: ReferralService,
    private readonly history: OrderHistoryService,
    private readonly config: AppConfig,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  async preview(buyerId: string, input: OrderCheckout): Promise<OrderPreview> {
    const { address, cards } = await this.prepare(buyerId, input);
    try {
      return await this.db.$transaction(async (tx) => {
        const lines = await this.stock.reserve(input.items, buyerId, cards, tx);
        const groups = quoteGroups(lines, address.district);
        throw new PreviewReady({
          groups: groups.map(({ view }) => view),
          total: totalOf(groups),
        });
      });
    } catch (error) {
      if (error instanceof PreviewReady) return error.value;
      throw error;
    }
  }

  async checkout(
    buyerId: string,
    input: OrderCheckout,
    idempotencyKey: string,
    ip: string,
  ): Promise<PurchaseOrder> {
    const fingerprint = createHash('sha256').update(canonicalJson(input)).digest('hex');
    const placed = async (tx?: DbClient) => {
      const row = await this.orders.findByIdempotencyKey(buyerId, idempotencyKey, tx);
      if (row && row.fingerprint !== fingerprint)
        throw AppException.conflict('IDEMPOTENCY_KEY_REUSED', 'Mã đặt hàng đã được sử dụng');
      return row?.id;
    };
    const previous = await placed();
    if (previous) return this.queries.purchase(buyerId, previous);
    const { address, cards } = await this.prepare(buyerId, input);
    const { name } = await this.profile.getProfile(buyerId);
    const id = await this.db.$transaction(
      async (tx) => {
        await this.orders.lockCheckout(buyerId, idempotencyKey, tx);
        const retry = await placed(tx);
        if (retry) return retry;
        const lines = await this.stock.reserve(input.items, buyerId, cards, tx);
        const groups = quoteGroups(lines, address.district);
        const total = totalOf(groups);
        const now = await this.orders.now(tx);
        const holdUntil = new Date(now.getTime() + HOLD_MS);
        await this.stock.hold(input.items, holdUntil, tx);
        const clicks = await this.freshClicks(buyerId, lines, now, tx);
        const addressText = [address.line1, address.ward, address.district, address.city]
          .filter(Boolean)
          .join(', ');
        const order = await this.orders.create(
          {
            buyerId,
            idempotencyKey,
            fingerprint,
            total,
            holdUntil,
            address: { ...address, name, addressText },
          },
          tx,
        );
        for (const group of groups) await this.placeGroup(order, group, clicks, tx);
        await this.requestPayment(order, now, ip, tx);
        await this.carts.clearOrdered(buyerId, input.items, tx);
        return order.id;
      },
      { timeout: 15_000 },
    );
    return this.queries.purchase(buyerId, id);
  }

  private async prepare(buyerId: string, { addressId, items }: OrderCheckout) {
    const address = await this.profile.getOwnedAddress(buyerId, addressId);
    if (!address) throw AppException.notFound('Không tìm thấy địa chỉ');
    const cards = await this.stock.cards(
      items.map(({ ref }) => ref),
      buyerId,
    );
    return { address, cards };
  }

  /**
   * Lượt bấm sau cùng của từng món, bỏ lượt đã tính cho một đơn trả tiền trước đó: mua lại mà không bấm lại thì không
   * có hoa hồng. Không cần khóa: đặt hai đơn cùng lúc cũng chỉ bằng bấm lại một lần, không ai được lợi hơn.
   */
  private async freshClicks(buyerId: string, lines: QuotedLine[], now: Date, tx: DbClient) {
    const items = lines.map(({ ref, sellerId }) => ({ ref, sellerId }));
    const clicks = await this.referrals.attribute(buyerId, items, now, tx);
    const used = await this.commissions.findUsedClicks(
      clicks.map(({ clickId }) => clickId),
      tx,
    );
    return clicks.filter(({ clickId }) => !used.has(clickId));
  }

  /** Một đơn con kèm dòng hàng, chỗ giữ và hoa hồng, ghi trong một lệnh. */
  private async placeGroup(
    order: { id: string; buyerId: string; holdUntil: Date },
    group: QuotedGroup,
    clicks: Attribution[],
    tx: DbClient,
  ) {
    const { sellerId, platformFee, view } = group;
    const rewards = group.lines.map((line) => commissionOf(line, order.buyerId, clicks));
    const items = group.lines.map((line, index) => {
      const { variantId, qty, unitPrice, title, category, variantLabel, photoKey, photoPath } =
        line;
      const listingId = variantId ? null : line.ref.id;
      const reward = rewards[index];
      const held = { listingId, variantId, qty, expiresAt: order.holdUntil };
      return {
        listingId,
        productId: variantId ? line.ref.id : null,
        variantId,
        qty,
        unitPrice,
        title,
        category,
        variantLabel,
        photoKey,
        photoPath,
        reservation: { create: { ...held, status: 'HELD' as const } },
        commission: reward ? { create: { ...reward, status: 'RESERVED' as const } } : undefined,
      };
    });
    const row = await this.orders.createGroup(
      {
        orderId: order.id,
        sellerId,
        channel: view.channel,
        sellerSnapshot: view.seller,
        status: 'PENDING_PAYMENT',
        subtotal: view.subtotal,
        shipping: view.shipping,
        protection: view.protection,
        total: view.total,
        platformFee,
        sellerNet: sellerNetOf(
          group,
          rewards.flatMap((reward) => reward ?? []),
        ),
        orderItems: { create: items },
      },
      tx,
    );
    await this.history.record(tx, { ...row, order }, 'orders.placed', order.buyerId);
  }

  private async requestPayment(
    order: { id: string; total: number; holdUntil: Date },
    createdAt: Date,
    ip: string,
    tx: DbClient,
  ) {
    const payment = {
      txnRef: 'O' + randomBytes(12).toString('hex').toUpperCase(),
      amount: order.total,
      createdAt,
      expiresAt: order.holdUntil,
    };
    const paymentUrl = this.provider.createPaymentUrl(
      {
        ...payment,
        bookingCode: order.id,
        // Người mua đọc dòng này ở cổng thanh toán: mã ngắn dễ đối chiếu hơn cả chuỗi id.
        orderInfo: 'Thanh toan don hang ' + order.id.slice(-8).toUpperCase(),
      },
      this.config.get('VNPAY_RETURN_URL'),
      ip,
    );
    await this.payments.create(
      {
        ...payment,
        paymentUrl,
        provider: this.provider.name,
        orderId: order.id,
        status: 'PENDING',
      },
      tx,
    );
  }
}
