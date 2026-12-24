/**
 * Repository đơn mẹ và đơn con. Mọi thay đổi trạng thái hay tiền đều khóa đơn con trước rồi đọc lại (`lock`),
 * nên hai yêu cầu cùng lúc chỉ có một yêu cầu thấy trạng thái cũ.
 */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma, SellerOrderStatus } from '../../../generated/prisma/client';

const details = {
  orderItems: { orderBy: { id: 'asc' } },
  orderRefund: true,
  orderReview: true,
  shipmentEvents: { orderBy: { createdAt: 'asc' } },
  returnRequest: true,
} satisfies Prisma.SellerOrderInclude;
const payment = {
  orderPayment: { include: { orderRefunds: { where: { sellerOrderId: null } } } },
} satisfies Prisma.OrderInclude;
const saleInclude = {
  ...details,
  order: { include: payment },
} satisfies Prisma.SellerOrderInclude;
const purchaseInclude = {
  ...payment,
  sellerOrders: { include: details, orderBy: { id: 'asc' } },
} satisfies Prisma.OrderInclude;
const lockedInclude = {
  order: true,
  orderItems: true,
  returnRequest: true,
  orderRefund: true,
} satisfies Prisma.SellerOrderInclude;

export type SaleRow = Prisma.SellerOrderGetPayload<{ include: typeof saleInclude }>;
export type PurchaseRow = Prisma.OrderGetPayload<{ include: typeof purchaseInclude }>;
export type LockedOrder = Prisma.SellerOrderGetPayload<{ include: typeof lockedInclude }>;

/** Hai bên của đơn con; người ngoài không tìm thấy gì. */
const partyOf = (userId: string) =>
  ({
    OR: [{ sellerId: userId }, { order: { buyerId: userId } }],
  }) satisfies Prisma.SellerOrderWhereInput;
/** Admin xem được mọi đơn, người khác chỉ đơn có mình. */
export type Viewer = { id: string; role: string };
const visibleTo = (viewer: Viewer) => (viewer.role === 'ADMIN' ? {} : partyOf(viewer.id));

@Injectable()
export class OrderRepository {
  constructor(private readonly db: PrismaService) {}

  /** Giờ của database sau khi chờ khóa, để hạn không tính theo lúc bắt đầu chờ. */
  async now(tx: DbClient = this.db) {
    return (await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() as now`)[0].now;
  }

  // ---- Khóa ----
  /** Khóa đơn con rồi đọc lại; `null` khi không có đơn này. */
  async lock(id: string, tx: DbClient): Promise<LockedOrder | null> {
    await tx.$queryRaw`SELECT id FROM seller_orders WHERE id=${id}::uuid FOR UPDATE`;
    return tx.sellerOrder.findUnique({ where: { id }, include: lockedInclude });
  }

  /** Khóa mọi đơn con của một lần thanh toán, theo id tăng dần. */
  async lockGroups(orderId: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM seller_orders WHERE order_id=${orderId}::uuid ORDER BY id FOR UPDATE`;
    return tx.sellerOrder.findMany({ where: { orderId }, include: { orderItems: true } });
  }

  async lockParent(orderId: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM orders WHERE id=${orderId}::uuid FOR UPDATE`;
    return tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { orderPayment: true },
    });
  }

  /** Giữ khóa cả khi bản ghi chống trùng HTTP đã hết hạn hoặc API mất phản hồi sau commit. */
  async lockCheckout(buyerId: string, idempotencyKey: string, tx: DbClient) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${buyerId}),hashtext(${idempotencyKey}))`;
  }

  // ---- Ghi ----
  create(data: Prisma.OrderUncheckedCreateInput, tx: DbClient) {
    return tx.order.create({ data });
  }

  createGroup(data: Prisma.SellerOrderUncheckedCreateInput, tx: DbClient) {
    return tx.sellerOrder.create({ data });
  }

  updateGroup(id: string, data: Prisma.SellerOrderUncheckedUpdateInput, tx: DbClient) {
    return tx.sellerOrder.update({ where: { id }, data });
  }

  async setHoldUntil(orderId: string, holdUntil: Date, tx: DbClient) {
    await tx.order.update({ where: { id: orderId }, data: { holdUntil } });
  }

  async addHistory(data: Prisma.OrderStatusHistoryUncheckedCreateInput, tx: DbClient) {
    await tx.orderStatusHistory.create({ data });
  }

  // ---- Đọc theo chủ ----
  findByIdempotencyKey(buyerId: string, idempotencyKey: string, tx: DbClient = this.db) {
    return tx.order.findUnique({
      where: { buyerId_idempotencyKey: { buyerId, idempotencyKey } },
      select: { id: true, fingerprint: true },
    });
  }

  listPurchases(buyerId: string): Promise<PurchaseRow[]> {
    return this.db.order.findMany({
      where: { buyerId },
      include: purchaseInclude,
      orderBy: { id: 'desc' },
    });
  }

  findPurchase(id: string, buyerId: string): Promise<PurchaseRow | null> {
    return this.db.order.findFirst({ where: { id, buyerId }, include: purchaseInclude });
  }

  listSales(sellerId: string): Promise<SaleRow[]> {
    return this.db.sellerOrder.findMany({
      where: { sellerId },
      include: saleInclude,
      orderBy: { id: 'desc' },
    });
  }

  findSale(id: string, sellerId: string): Promise<SaleRow | null> {
    return this.db.sellerOrder.findFirst({ where: { id, sellerId }, include: saleInclude });
  }

  /** Đơn con này có phải do người này mua không; trả id đơn mẹ. */
  findBought(id: string, buyerId: string) {
    return this.db.sellerOrder.findFirst({
      where: { id, order: { buyerId } },
      select: { orderId: true },
    });
  }

  async findShipmentEvents(id: string, userId: string) {
    const row = await this.db.sellerOrder.findFirst({
      where: { id, ...partyOf(userId) },
      select: { shipmentEvents: { orderBy: { stage: 'asc' } } },
    });
    return row?.shipmentEvents ?? null;
  }

  async findReturnPhotoKeys(id: string, viewer: Viewer) {
    const row = await this.db.sellerOrder.findFirst({
      where: { id, ...visibleTo(viewer) },
      select: { returnRequest: { select: { photoKeys: true } } },
    });
    return row?.returnRequest?.photoKeys ?? [];
  }

  /** Ảnh chụp lúc đặt, vẫn đọc được khi tin đã ẩn hoặc sản phẩm đã gỡ. */
  async findItemPhotoKey(itemId: string, viewer: Viewer) {
    const item = await this.db.orderItem.findFirst({
      where: { id: itemId, sellerOrder: visibleTo(viewer) },
      select: { photoKey: true },
    });
    return item?.photoKey ?? null;
  }

  // ---- Admin và worker ----
  getSale(id: string, tx: DbClient): Promise<SaleRow> {
    return tx.sellerOrder.findUniqueOrThrow({ where: { id }, include: saleInclude });
  }

  /** Chỉ dùng cho admin và worker: không lọc theo chủ. */
  findGroup(id: string, tx: DbClient = this.db) {
    return tx.sellerOrder.findUnique({
      where: { id },
      select: { orderId: true, status: true, sellerId: true },
    });
  }

  findWithHistory(id: string, tx: DbClient) {
    return tx.sellerOrder.findUnique({
      where: { id },
      include: {
        ...saleInclude,
        orderStatusHistorys: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
  }

  page({
    status,
    before,
    take,
  }: {
    status?: SellerOrderStatus;
    before?: string;
    take: number;
  }): Promise<SaleRow[]> {
    return this.db.sellerOrder.findMany({
      where: { status, id: before ? { lt: before } : undefined },
      orderBy: { id: 'desc' },
      take,
      include: saleInclude,
    });
  }

  /** Tiền bán đang chờ: đã trả tiền, chưa hết hạn báo lỗi. */
  listAwaitingPayout(sellerId: string, tx: DbClient) {
    return tx.sellerOrder.findMany({
      where: { sellerId, status: { in: ['AWAITING_PICKUP', 'SHIPPING', 'DELIVERED'] } },
      include: { orderItems: true },
    });
  }

  findExpiredHolds(now: Date, take: number) {
    return this.db.order.findMany({
      where: { holdUntil: { lte: now }, orderPayment: { status: 'PENDING' } },
      select: { id: true },
      orderBy: { holdUntil: 'asc' },
      take,
    });
  }

  findReportsDue(now: Date, take: number) {
    return this.db.sellerOrder.findMany({
      where: {
        status: 'DELIVERED',
        heldForReturn: false,
        reportUntil: { lte: now },
        OR: [{ returnRequest: null }, { returnRequest: { status: 'REJECTED' } }],
      },
      select: { id: true },
      orderBy: { reportUntil: 'asc' },
      take,
    });
  }
}
