// Đặt hàng: cố định nguồn giá, người nhận và hoa hồng tại thời điểm giữ.
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  itemRefKey,
  type CartLine,
  type OrderCheckout,
  type OrderPreview,
  type OrderChannel,
  type SellerQuote,
  type OrderLineView,
} from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { AppConfig } from '../../../common/config/app-config';
import { canonicalJson } from '../../../common/http/idempotency';
import { AppException } from '../../../common/http/app.exception';
import { ProfileService } from '../../profile';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../../payments';
import { ReferralService } from '../ports';
import { OrderStockService } from './order-stock.service';
import { OrderRepository } from '../repository/order.repository';
import { OrderHistoryService } from './order-history.service';
import { fees } from '../domain/fees';

type Line = Awaited<ReturnType<OrderStockService['reserve']>>[number];
type Attribution = Awaited<ReturnType<ReferralService['attribute']>>[number];
type Group = ReturnType<typeof quote>;
function quote(lines: Line[], district: string) {
  const { seller, sellerId, ref } = lines[0];
  const channel: OrderChannel = ref.kind === 'LISTING' ? 'RESALE' : 'SHOP';
  const { platformFee, ...amounts } = fees(channel, lines, district);
  const items = lines.map(
    ({
      ref,
      variantId,
      qty,
      title,
      variantLabel,
      category,
      photoPath,
      unitPrice,
    }): OrderLineView => ({
      ref,
      variantId,
      qty,
      title,
      variantLabel,
      category,
      photoPath,
      unitPrice,
    }),
  );
  const view: SellerQuote = { channel, seller, items, ...amounts };
  return { sellerId, platformFee, view, lines };
}

function groupLines(lines: Line[], district: string) {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const key = line.sellerId + line.ref.kind;
    const group = groups.get(key) ?? [];
    group.push(line);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => quote(group, district));
}

function commission(line: Line, buyerId: string, clicks: Attribution[]) {
  const click = clicks.find((c) => itemRefKey(c.ref) === itemRefKey(line.ref));
  if (!click || click.referrerId === buyerId || click.referrerId === line.sellerId) return;
  const ratePercent = line.ref.kind === 'LISTING' ? 1 : click.ratePercent;
  if (ratePercent <= 0 || ratePercent > 20) return;
  const amount = Math.floor((line.qty * line.unitPrice * ratePercent) / 100);
  return {
    referrerId: click.referrerId,
    clickId: click.clickId,
    ratePercent,
    amount,
    status: 'RESERVED' as const,
  };
}

// Cổng kho chỉ có reserve. Xem trước đi cùng đường tính giá rồi rollback cả giao dịch.
class PreviewReady extends Error {
  constructor(readonly value: OrderPreview) {
    super();
  }
}
@Injectable()
export class OrderCheckoutService {
  constructor(
    private readonly db: PrismaService,
    private readonly repo: OrderRepository,
    private readonly stock: OrderStockService,
    private readonly profile: ProfileService,
    private readonly referrals: ReferralService,
    private readonly history: OrderHistoryService,
    private readonly config: AppConfig,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  private async prepare(buyerId: string, { addressId, items }: OrderCheckout) {
    const address = await this.profile.getOwnedAddress(buyerId, addressId);
    if (!address) throw AppException.notFound('Không tìm thấy địa chỉ');
    const cards = await this.stock.cards(
      items.map((i) => i.ref),
      buyerId,
    );
    return { address, cards };
  }

  async preview(buyerId: string, input: OrderCheckout): Promise<OrderPreview> {
    const { address, cards } = await this.prepare(buyerId, input);
    try {
      return await this.db.$transaction(async (tx) => {
        const lines = await this.stock.reserve(input.items, buyerId, cards, tx);
        const groups = groupLines(lines, address.district);
        throw new PreviewReady({ groups: groups.map((g) => g.view), total: this.total(groups) });
      });
    } catch (error) {
      if (error instanceof PreviewReady) return error.value;
      throw error;
    }
  }

  private total(groups: Group[]) {
    const amount = groups.reduce((n, g) => n + g.view.total, 0);
    if (amount > 2147483647)
      throw AppException.conflict('ORDER_LIMIT', 'Tổng đơn vượt hạn mức thanh toán');
    return amount;
  }

  async checkout(buyerId: string, input: OrderCheckout, idempotencyKey: string, ip: string) {
    const fingerprint = createHash('sha256').update(canonicalJson(input)).digest('hex');
    const where = { buyerId_idempotencyKey: { buyerId, idempotencyKey } };
    const existing = async (tx: DbClient) => {
      const row = await tx.order.findUnique({ where });
      if (row && row.fingerprint !== fingerprint)
        throw AppException.conflict('IDEMPOTENCY_KEY_REUSED', 'Mã đặt hàng đã được sử dụng');
      return row?.id;
    };
    const previous = await existing(this.db);
    if (previous) return previous;
    const { address, cards } = await this.prepare(buyerId, input);
    const { name } = await this.profile.getProfile(buyerId);
    return this.db.$transaction(
      async (tx) => {
        // Giữ khóa cả khi bản ghi chống trùng HTTP đã hết hạn hoặc API mất phản hồi sau commit.
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${buyerId}),hashtext(${idempotencyKey}))`;
        const retry = await existing(tx);
        if (retry) return retry;
        const lines = await this.stock.reserve(input.items, buyerId, cards, tx);
        const groups = groupLines(lines, address.district);
        const total = this.total(groups);
        const now = await this.repo.now(tx);
        const holdUntil = new Date(now.getTime() + 900000);
        await this.stock.hold(input.items, holdUntil, tx);
        const clicks = await this.referrals.attribute(
          buyerId,
          lines.map(({ ref, sellerId }) => ({ ref, sellerId })),
          now,
          tx,
        );
        const addressText = [address.line1, address.ward, address.district, address.city]
          .filter(Boolean)
          .join(', ');
        const order = await tx.order.create({
          data: {
            buyerId,
            idempotencyKey,
            fingerprint,
            total,
            holdUntil,
            address: { ...address, name, addressText },
          },
        });
        for (const group of groups) await this.createGroup(tx, order, group, clicks);
        const pay = {
          txnRef: 'O' + randomBytes(12).toString('hex').toUpperCase(),
          amount: total,
          createdAt: now,
          expiresAt: holdUntil,
        };
        const paymentUrl = this.provider.createPaymentUrl(
          {
            ...pay,
            bookingCode: order.id,
            // Người mua đọc dòng này ở cổng thanh toán: mã ngắn dễ đối chiếu hơn cả chuỗi id.
            orderInfo: 'Thanh toan don hang ' + order.id.slice(-8).toUpperCase(),
          },
          this.config.get('VNPAY_RETURN_URL'),
          ip,
        );
        await tx.orderPayment.create({
          data: {
            ...pay,
            paymentUrl,
            provider: this.provider.name,
            orderId: order.id,
            status: 'PENDING',
          },
        });
        await tx.cart.deleteMany({ where: { buyerId, OR: input.items.map(cartFilter) } });
        return order.id;
      },
      { timeout: 15000 },
    );
  }

  private async createGroup(
    tx: DbClient,
    order: { id: string; buyerId: string; holdUntil: Date },
    group: Group,
    clicks: Attribution[],
  ) {
    const { lines, sellerId, platformFee, view } = group;
    const { channel, subtotal, shipping, protection, total, seller } = view;
    let sellerNet = subtotal - platformFee;
    const items = lines.map((line) => {
      const { variantId, qty, unitPrice, title, category, variantLabel, photoKey, photoPath } =
        line;
      const listingId = variantId ? null : line.ref.id;
      const reward = commission(line, order.buyerId, clicks);
      // Đồ cũ trích hoa hồng từ phí sàn, chỉ shop bị trừ thêm trên tiền bán.
      if (reward && channel === 'SHOP') sellerNet -= reward.amount;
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
        reservation: {
          create: {
            listingId,
            variantId,
            qty,
            status: 'HELD' as const,
            expiresAt: order.holdUntil,
          },
        },
        commission: reward ? { create: reward } : undefined,
      };
    });
    const row = await tx.sellerOrder.create({
      data: {
        orderId: order.id,
        sellerId,
        channel,
        sellerSnapshot: seller,
        status: 'PENDING_PAYMENT',
        subtotal,
        shipping,
        protection,
        total,
        platformFee,
        sellerNet,
        orderItems: { create: items },
      },
    });
    await this.history.record(tx, row, 'orders.placed', order.buyerId);
  }
}

export function cartFilter(i: CartLine) {
  return {
    itemId: i.ref.id,
    kind: i.ref.kind,
    variantId: i.variantId,
    qty: i.qty,
    seenPrice: i.seenPrice,
  };
}
