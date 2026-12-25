// Test service: dùng đồng hồ cố định và cổng tiền giả, khóa thật được kiểm trong e2e.
import { randomUUID } from 'node:crypto';
import { ShippingService } from './shipping.service';
import { ReturnService } from './return.service';
import { OrderAdminService } from './order-admin.service';
import { DemoService } from './demo.service';
import { FulfilmentRepository } from '../repository/fulfilment.repository';
import { OrderRepository } from '../repository/order.repository';
import { FulfilmentService } from './fulfilment.service';
import { OrderHistoryService } from './order-history.service';
import type { OrderMoneyService } from './order-money.service';

const now = new Date('2026-12-01T00:00:00Z');
const hour = 3600000;
const buyer = randomUUID();
const seller = randomUUID();
const id = randomUUID();
const input = { reason: 'DAMAGED_IN_TRANSIT', note: 'Vỡ', photoKeys: ['orders/test.jpg'] } as const;
function fixture(status = 'DELIVERED', returnStatus?: string, reason = 'DAMAGED_IN_TRANSIT') {
  const row = {
    id,
    sellerId: seller,
    order: { buyerId: buyer },
    status,
    channel: 'SHOP',
    orderItems: [{ title: 'Đèn', productId: 'product' }],
    heldForReturn: !!returnStatus,
    reportUntil: new Date(+now + hour),
    returnRequest: returnStatus
      ? { id: 'request', ...input, reason, status: returnStatus, respondBy: new Date(+now + hour) }
      : null,
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ now }]),
    order: { findUniqueOrThrow: jest.fn(), update: jest.fn() },
    sellerOrder: {
      findUnique: jest.fn(),
      update: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(row),
      findMany: jest.fn().mockResolvedValue([]),
    },
    shipmentEvent: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn() },
    orderStatusHistory: { create: jest.fn() },
    orderReview: { findUnique: jest.fn(), create: jest.fn() },
    returnRequest: {
      update: jest.fn().mockImplementation(({ data }) => ({ ...row.returnRequest, ...data })),
    },
  };
  const db = { ...tx, $transaction: (run: (client: typeof tx) => unknown) => run(tx) };
  // Repository thật trên client giả: chỉ thay khóa và đồng hồ, câu lệnh ghi vẫn được kiểm ở `tx`.
  const orders = Object.assign(new OrderRepository(db as never), {
    lock: jest.fn().mockResolvedValue(row),
    now: jest.fn().mockResolvedValue(now),
  });
  const fulfilment = new FulfilmentRepository(db as never);
  const money = {
    release: jest.fn(),
    refund: jest.fn(),
    resume: jest.fn(),
    holdForReturn: jest.fn(),
  };
  const audit = { record: jest.fn() },
    outbox = { enqueue: jest.fn() },
    ratings = { addRating: jest.fn() };
  const history = new OrderHistoryService(orders, audit as never, outbox as never);
  const flow = new FulfilmentService(db as never, orders, history, audit as never);
  const shipping = new ShippingService(
    flow,
    orders,
    fulfilment,
    history,
    audit as never,
    money as unknown as OrderMoneyService,
    ratings as never,
  );
  const returns = new ReturnService(
    flow,
    orders,
    fulfilment,
    history,
    money as unknown as OrderMoneyService,
    {} as never,
  );
  const config = { get: jest.fn().mockReturnValue(true) };
  const admin = new OrderAdminService(
    db as never,
    orders,
    {} as never,
    {} as never,
    returns,
    config as never,
  );
  const payments = { expireIfDue: jest.fn() };
  const demo = new DemoService(
    config as never,
    db as never,
    orders,
    fulfilment,
    audit as never,
    flow,
    shipping,
    returns,
    payments as never,
  );
  return {
    shipping,
    returns,
    admin,
    demo,
    payments,
    money,
    ratings,
    row,
    tx,
    config,
    audit,
    outbox,
  };
}
describe('ShippingService', () => {
  it.each([
    ['RESALE', 3],
    ['SHOP', 7],
  ] as const)('giao %s cho báo lỗi %i ngày', async (channel, days) => {
    const { tx, row, shipping, outbox } = fixture('SHIPPING');
    row.channel = channel;
    tx.shipmentEvent.findFirst.mockResolvedValue({
      stage: 'IN_TRANSIT',
      createdAt: new Date(+now - 2 * hour),
    });
    await shipping.advance(id, now);
    expect(tx.sellerOrder.update).toHaveBeenCalledWith({
      where: { id },
      data: {
        status: 'DELIVERED',
        deliveredAt: now,
        reportUntil: new Date(+now + days * 24 * hour),
      },
    });
    // Cập nhật trực tiếp cho người mua và người bán, cùng một thông báo cho người mua.
    expect(outbox.enqueue).toHaveBeenCalledTimes(3);
  });
  it('chặn người bán khác và người lạ', async () => {
    const { shipping } = fixture();
    await expect(shipping.handover('other', id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(shipping.confirm('other', id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('không giải ngân khi đang trả', async () => {
    const { shipping, money } = fixture('DELIVERED', 'OPEN');
    await expect(shipping.confirm(buyer, id)).rejects.toMatchObject({ code: 'ORDER_HELD' });
    expect(money.release).not.toHaveBeenCalled();
  });
  it('cộng điểm đúng một lần sau hoàn tất', async () => {
    const { shipping, ratings, tx } = fixture('COMPLETED');
    await shipping.review(buyer, id, { rating: 4 });
    tx.orderReview.findUnique.mockResolvedValue({ rating: 4 });
    await expect(shipping.review(buyer, id, { rating: 1 })).rejects.toMatchObject({
      code: 'ORDER_REVIEW_EXISTS',
    });
    expect(ratings.addRating).toHaveBeenCalledTimes(1);
  });
});
describe('ReturnService', () => {
  it('hỏng khi giao vẫn phải chờ hàng về', async () => {
    const { returns, money, tx } = fixture('DELIVERED', 'RETURNING');
    const received = () => returns.reply(seller, id, { action: 'RECEIVED', note: 'Nhận' });
    await expect(received()).rejects.toMatchObject({ code: 'RETURN_INVALID_TRANSITION' });
    expect(money.refund).not.toHaveBeenCalled();
    tx.shipmentEvent.findUnique.mockResolvedValue({ stage: 'RETURNED' });
    await received();
    expect(money.refund).toHaveBeenCalledWith(id, { reason: input.reason, restock: false }, tx);
  });
  it('chuyển admin khi đến hạn trả lời', async () => {
    const { returns, row } = fixture('DELIVERED', 'OPEN');
    row.returnRequest!.respondBy = now;
    await expect(returns.expireResponse(id)).resolves.toBe(true);
  });
});
describe('OrderAdminService', () => {
  it('không duyệt đổi ý thay người bán', async () => {
    const { admin } = fixture('DELIVERED', 'REVIEWING', 'CHANGE_OF_MIND');
    await expect(
      admin.resolve('admin', id, { action: 'APPROVE', note: 'Đồng ý' }),
    ).rejects.toMatchObject({ code: 'RETURN_INVALID_TRANSITION' });
  });
  it('bác rồi mới mở khóa tiền', async () => {
    const { admin, money, tx } = fixture('DELIVERED', 'REVIEWING');
    expect((await admin.resolve('admin', id, { action: 'REJECT', note: 'Bác' })).status).toBe(
      'REJECTED',
    );
    expect(money.resume).toHaveBeenCalledWith(id, tx);
  });
});
describe('DemoService', () => {
  it('hạn thanh toán thuộc đơn cha, gọi lại hàm hết giữ giỏ cùng giao dịch', async () => {
    const { tx, demo, payments } = fixture('PENDING_PAYMENT');
    const orderId = randomUUID();
    tx.sellerOrder.findUnique.mockResolvedValue({ orderId });
    tx.order.findUniqueOrThrow.mockResolvedValue({
      holdUntil: new Date(+now + hour),
      orderPayment: { status: 'PENDING' },
    });
    payments.expireIfDue.mockResolvedValue(true);
    await demo.accelerate('admin', id, { deadline: 'PAYMENT' });
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: orderId },
      data: { holdUntil: now },
    });
    expect(payments.expireIfDue).toHaveBeenCalledWith(orderId, now, tx);
    expect(tx.sellerOrder.update).not.toHaveBeenCalled();
  });
  it('tắt thì cả hai lệnh trả 404', async () => {
    const { config, demo } = fixture();
    config.get.mockReturnValue(false);
    await expect(demo.advance('admin', id, {})).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(demo.accelerate('admin', id, { deadline: 'REPORT' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
  it('tua đúng hạn báo lỗi rồi nhả và audit', async () => {
    const { demo, tx, money, audit } = fixture();
    await demo.accelerate('admin', id, { deadline: 'REPORT' });
    expect(tx.sellerOrder.update).toHaveBeenCalledWith({
      where: { id },
      data: { reportUntil: now },
    });
    expect(money.release).toHaveBeenCalledWith(id, tx);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ actorId: 'admin' }), tx);
  });
});
