// API đơn hàng: giỏ, đọc theo chủ và thao tác của người mua.
import { Injectable } from '@nestjs/common';
import {
  itemRefSchema,
  type CartLine,
  type OrderCart,
  type OrderCheckout,
  type OrderReviewInput,
  type OrderWallet,
} from '@homecare/shared';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { AppException } from '../../../common/http/app.exception';
import { StorageService } from '../../../infra/storage';
import { OrderCheckoutService, cartFilter } from './order-checkout.service';
import { OrderStockService } from './order-stock.service';
import { OrderPaymentService } from './order-payment.service';
import { ShippingService } from './shipping.service';
import { saleInclude, purchaseInclude, sellerOrderView, purchaseView } from './order-view';
import { OrderWalletService } from './order-wallet.service';

@Injectable()
export class OrderService {
  constructor(
    private readonly db: PrismaService,
    private readonly checkoutService: OrderCheckoutService,
    private readonly stock: OrderStockService,
    private readonly payments: OrderPaymentService,
    private readonly shipping: ShippingService,
    private readonly wallet: OrderWalletService,
    private readonly storage: StorageService,
  ) {}
  async cart(buyerId: string): Promise<OrderCart> {
    const rows = await this.db.cart.findMany({ where: { buyerId }, orderBy: { id: 'asc' } });
    const refs = rows.map((i) => itemRefSchema.parse({ kind: i.kind, id: i.itemId }));
    const cards = await this.stock.cards(refs, buyerId);
    return rows.map(({ id, qty, seenPrice, variantId, version }, j) => ({
      id,
      ref: refs[j],
      variantId,
      version: version ?? undefined,
      qty,
      seenPrice: cards[j].availability === 'UNAVAILABLE' ? 0 : seenPrice,
      card: cards[j],
    }));
  }
  async put(buyerId: string, input: CartLine) {
    const [card] = await this.stock.cards([input.ref], buyerId);
    if (card.isMine) throw AppException.conflict('ITEM_IS_YOURS', 'Không thể thêm món của bạn');
    if (card.availability !== 'AVAILABLE')
      throw AppException.conflict('ITEM_UNAVAILABLE', 'Món này không còn bán');
    await this.db.$transaction(async (tx) => {
      const key = input.variantId ?? input.ref.id;
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${buyerId}),hashtext(${key}))`;
      const where = {
        buyerId,
        variantId: input.variantId,
        ...(!input.variantId ? { itemId: key } : {}),
      };
      const data = { ...cartFilter(input), buyerId, version: input.version ?? null };
      if (!(await tx.cart.updateMany({ where, data })).count) await tx.cart.create({ data });
    });
    return this.cart(buyerId);
  }
  async remove(buyerId: string, id: string) {
    if (!(await this.db.cart.deleteMany({ where: { id, buyerId } })).count)
      throw AppException.notFound();
  }
  preview(buyerId: string, input: OrderCheckout) {
    return this.checkoutService.preview(buyerId, input);
  }
  async checkout(buyerId: string, input: OrderCheckout, key: string, ip: string) {
    const id = await this.checkoutService.checkout(buyerId, input, key, ip);
    return this.purchase(buyerId, id);
  }
  async purchases(buyerId: string) {
    const rows = await this.db.order.findMany({
      where: { buyerId },
      include: purchaseInclude,
      orderBy: { id: 'desc' },
    });
    return rows.map(purchaseView);
  }
  async purchase(buyerId: string, id: string) {
    const row = await this.db.order.findFirst({ where: { id, buyerId }, include: purchaseInclude });
    if (!row) throw AppException.notFound();
    return purchaseView(row);
  }
  /** Ảnh chụp lúc đặt: người mua, người bán của đơn con và admin đọc được, người khác 404. */
  async itemPhoto(user: { id: string; role: string }, itemId: string): Promise<Buffer> {
    const item = await this.db.orderItem.findFirst({
      where: {
        id: itemId,
        ...(user.role === 'ADMIN'
          ? {}
          : { sellerOrder: { OR: [{ sellerId: user.id }, { order: { buyerId: user.id } }] } }),
      },
      select: { photoKey: true },
    });
    if (!item?.photoKey) throw AppException.notFound('Không tìm thấy ảnh');
    return this.storage.read(item.photoKey);
  }
  async sales(sellerId: string) {
    const rows = await this.db.sellerOrder.findMany({
      where: { sellerId },
      include: saleInclude,
      orderBy: { id: 'desc' },
    });
    return rows.map((row) => sellerOrderView(row, 'SELLER'));
  }
  async sale(sellerId: string, id: string) {
    const row = await this.db.sellerOrder.findFirst({
      where: { id, sellerId },
      include: saleInclude,
    });
    if (!row) throw AppException.notFound();
    return sellerOrderView(row, 'SELLER');
  }
  async cancel(buyerId: string, id: string) {
    const group = await this.db.sellerOrder.findFirst({ where: { id, order: { buyerId } } });
    if (!group) throw AppException.notFound();
    await this.payments.cancel(group.orderId, id, buyerId);
  }
  // Hai thao tác sau khi giao nằm ở ShippingService, cùng khóa và cùng cách ghi dấu vết với giao hàng.
  confirm(buyerId: string, id: string) {
    return this.shipping.confirm(buyerId, id);
  }
  review(buyerId: string, id: string, input: OrderReviewInput) {
    return this.shipping.review(buyerId, id, input);
  }
  myWallet(userId: string): Promise<OrderWallet> {
    return this.wallet.read(userId);
  }
}
