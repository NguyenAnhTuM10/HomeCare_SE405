// Kiểm thử lớp service booking cho báo giá kiểm định theo spec resale §6.2 và §6.4.
// Mô phỏng cập nhật tiền và trạng thái trong giao dịch để kiểm cả những lần gọi lại.
import type { DbClient } from '../../../common/prisma/prisma.service';
import sharp from 'sharp';
import { EventEmitter } from 'node:events';
import { CatalogService } from '../../catalog';
import { InspectionQuoteGate } from '../client/inspection-quote.gate';
import { BookingInspectionService } from './booking-inspection.service';
import { BookingQueryService } from './booking-query.service';
import { RepairQuoteService } from './repair-quote.service';

const createdAt = new Date('2026-12-24T08:00:00Z');
const atMinute = (minute: number) => new Date(createdAt.getTime() + minute * 60_000);
const line = { code: 'washer.drain-pump', price: 300_000, title: 'Bơm xả' };
const pending = {
  id: 'quote',
  lines: [line],
  amount: 300_000,
  total: 465_000,
  approved: null,
  createdAt,
  decidedAt: null,
  voidedAt: null,
};

function setup(discount = 0) {
  const booking = {
    id: 'booking',
    customerId: 'customer',
    technicianId: 'technician',
    serviceId: 'service',
    status: 'IN_PROGRESS',
    version: 1,
    subtotal: 150_000,
    total: 165_000 - discount,
    platformFee: 15_000,
    discount,
  };
  let quote:
    | (Omit<typeof pending, 'approved' | 'decidedAt' | 'voidedAt'> & {
        approved: boolean | null;
        decidedAt: Date | null;
        voidedAt: Date | null;
      })
    | null = null;
  const client = { id: Symbol('transaction') } as unknown as DbClient;
  const bookings = {
    createQuote: jest.fn(async (data) => (quote = { ...pending, ...data })),
    setQuoteDecision: jest.fn(async (_id: string, approved: boolean, decidedAt: Date) => {
      // Prisma update trả về dòng vừa ghi; service dùng dòng đó để ghi lịch sử.
      return (quote = { ...quote!, approved, decidedAt });
    }),
    updateBookingForQuote: jest.fn(
      async (_id: string, adjustment: { amount: number; total: number } | null) => {
        booking.version++;
        if (adjustment) {
          booking.subtotal += adjustment.amount;
          booking.total = adjustment.total;
        }
      },
    ),
    lockAssignedById: jest.fn().mockResolvedValue(true),
    lockOwnedById: jest.fn().mockResolvedValue(true),
    lockById: jest.fn(),
    findById: jest.fn(async () => ({ ...booking })),
    findOwnedById: jest.fn(async () => ({ ...booking })),
    latestQuote: jest.fn(async () => quote),
    findApprovedQuote: jest.fn(async () => {
      if (!quote?.approved) return null;
      const { id, lines, amount, decidedAt, voidedAt } = quote;
      return { id, lines, amount, decidedAt, voidedAt };
    }),
    voidQuote: jest.fn(async (_id: string, voidedAt: Date) => {
      quote = { ...quote!, voidedAt };
    }),
    updateStatusIfVersion: jest.fn(async (_id, version, data) => {
      if (version !== booking.version) return 0;
      Object.assign(booking, data, { version: version + 1 });
      return 1;
    }),
    addStatusHistory: jest.fn(),
    decisions: { emit: jest.fn() },
  };
  const catalogRepository = {
    getServiceSummary: jest.fn().mockResolvedValue({ domain: 'INSPECTION' }),
    listRepairItems: jest.fn().mockResolvedValue([
      { code: line.code, title: line.title, minimum: 200_000, maximum: 450_000 },
      { code: 'fridge.fan', title: 'Quạt', minimum: 250_000, maximum: 550_000 },
    ]),
  };
  const catalog = new CatalogService(
    catalogRepository as unknown as ConstructorParameters<typeof CatalogService>[0],
  );
  const audit = { record: jest.fn() };
  const outbox = { enqueue: jest.fn() };
  const storage = { head: jest.fn(), putOnce: jest.fn() };
  const gate = new InspectionQuoteGate();
  // Người chờ chỉ được đọc quyết định sau khi giao dịch đã hoàn tất (§6.7).
  const prisma = {
    $transaction: async (run: (db: DbClient) => unknown) => {
      const before = bookings.decisions.emit.mock.calls.length;
      const result = await run(client);
      expect(bookings.decisions.emit).toHaveBeenCalledTimes(before);
      return result;
    },
  };
  const repairs = new RepairQuoteService(
    ...([
      storage,
      prisma,
      bookings,
      catalog,
      audit,
      outbox,
      gate,
    ] as unknown as ConstructorParameters<typeof RepairQuoteService>),
  );
  const inspections = new BookingInspectionService(
    ...([{}, bookings, catalog, audit] as unknown as ConstructorParameters<
      typeof BookingInspectionService
    >),
  );
  return {
    booking,
    bookings,
    catalogRepository,
    client,
    audit,
    outbox,
    storage,
    gate,
    repairs,
    inspections,
    setPending: (approved: boolean | null = null) => {
      quote = { ...pending, approved, total: pending.total - discount };
    },
  };
}

describe('báo giá sửa trong lượt kiểm định', () => {
  afterEach(() => jest.useRealTimers());

  it.each([
    'chưa đăng ký',
    'cổng từ chối',
    'sai loại máy',
    'ngoài khung',
    'ARRIVED',
    'đã báo giá',
    'đã từ chối',
  ])('từ chối không ghi dữ liệu khi %s', async (reason) => {
    const { gate, repairs, booking, setPending, bookings, audit, outbox } = setup();
    if (reason !== 'chưa đăng ký') {
      gate.register(async () => (reason === 'cổng từ chối' ? null : { category: 'WASHER' }));
    }
    if (reason === 'ARRIVED') booking.status = 'ARRIVED';
    if (reason === 'đã báo giá') setPending();
    if (reason === 'đã từ chối') setPending(false);
    const code = reason === 'sai loại máy' ? 'fridge.fan' : line.code;
    const price = reason === 'ngoài khung' ? 450_001 : line.price;
    await expect(
      repairs.propose('booking', 'technician', {
        lines: [{ code, price }],
        note: 'Lỗi',
        photos: ['photo'],
      }),
    ).rejects.toMatchObject({
      code: 'BOOKING_GUARD_FAILED',
      message: ['sai loại máy', 'ngoài khung'].includes(reason)
        ? 'Hạng mục không hợp lệ hoặc giá ngoài khung'
        : 'Không thể thay đổi báo giá này',
    });
    expect(bookings.createQuote).not.toHaveBeenCalled();
    expect(bookings.updateBookingForQuote).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('từ chối báo giá trên lịch sửa chữa thường vì giá đã chốt lúc đặt', async () => {
    const { catalogRepository, repairs, bookings } = setup();
    catalogRepository.getServiceSummary.mockResolvedValue({ domain: 'REPAIR' });
    await expect(
      repairs.propose('booking', 'technician', { lines: [line], note: 'Lỗi', photos: ['photo'] }),
    ).rejects.toMatchObject({ message: 'Dịch vụ này đã chốt giá, không báo giá thêm' });
    expect(bookings.createQuote).not.toHaveBeenCalled();
  });

  it('chỉ tải ảnh khi cổng cho phép và chưa có báo giá', async () => {
    const { gate, repairs, client, storage, bookings, booking } = setup();
    const bytes = await sharp({
      create: { width: 1, height: 1, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    await expect(repairs.upload('booking', 'technician', bytes)).rejects.toMatchObject({
      code: 'BOOKING_GUARD_FAILED',
    });
    expect(storage.putOnce).not.toHaveBeenCalled();
    const check = jest.fn(async () => ({ category: 'WASHER' as const }));
    gate.register(check);
    const { photoId } = await repairs.upload('booking', 'technician', bytes);
    expect(check).toHaveBeenCalledWith('booking', client);
    expect(storage.putOnce).toHaveBeenCalledWith(
      'quotes/booking/technician/' + photoId,
      'image/jpeg',
      expect.any(Buffer),
    );
    storage.head.mockResolvedValue({ size: 123, contentType: 'image/jpeg' });
    await expect(
      repairs.propose('booking', 'technician', {
        lines: [{ code: line.code, price: line.price }],
        note: 'Bơm hỏng',
        photos: [photoId],
      }),
    ).resolves.toEqual({ id: 'quote', total: 465_000, amount: 300_000, approved: null });
    expect(bookings.createQuote).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: 'booking',
        total: 465_000,
        amount: 300_000,
      }),
      client,
    );
    expect(bookings.updateBookingForQuote).toHaveBeenCalledWith('booking', null, client);
    expect(booking).toMatchObject({ subtotal: 150_000, total: 165_000, version: 2 });
    await expect(repairs.upload('booking', 'technician', bytes)).rejects.toMatchObject({
      code: 'BOOKING_GUARD_FAILED',
    });
    expect(storage.putOnce).toHaveBeenCalledTimes(1);
  });

  it.each([0, 25_000])(
    'duyệt ở phút 14 và chỉ trừ tiền sửa một lần (giảm %i)',
    async (discount) => {
      jest.useFakeTimers().setSystemTime(atMinute(14));
      const { booking, bookings, repairs, inspections, client, setPending, audit, outbox } =
        setup(discount);
      setPending();
      await repairs.decide('booking', 'customer', 'quote', true);
      expect(bookings.setQuoteDecision).toHaveBeenCalledWith('quote', true, atMinute(14), client);
      expect(bookings.updateBookingForQuote).toHaveBeenCalledWith(
        'booking',
        { amount: 300_000, total: 465_000 - discount },
        client,
      );
      expect(bookings.addStatusHistory).toHaveBeenCalledWith(expect.anything(), client);
      expect(audit.record).toHaveBeenCalledWith(expect.anything(), client);
      expect(outbox.enqueue).toHaveBeenCalledWith(client, expect.anything());
      expect(bookings.decisions.emit).toHaveBeenCalledTimes(1);
      expect(bookings.decisions.emit).toHaveBeenCalledWith('quote');
      expect(booking).toMatchObject({ subtotal: 450_000, total: 465_000 - discount, version: 2 });
      await expect(inspections.getApprovedQuote('booking', client)).resolves.toEqual({
        id: 'quote',
        lines: [line],
        amount: 300_000,
        voidedAt: null,
        decidedAt: atMinute(14),
      });
      await expect(inspections.removeRepairAmount('booking', 'quote', client)).resolves.toBe(
        300_000,
      );
      await expect(inspections.removeRepairAmount('booking', 'quote', client)).resolves.toBe(0);
      expect(booking).toMatchObject({
        subtotal: 150_000,
        total: 165_000 - discount,
        discount,
        platformFee: 15_000,
        version: 3,
      });
      expect(audit.record).toHaveBeenCalledTimes(2);
    },
  );

  it('từ chối quyết định ở phút 15 và hết hạn đúng một lần với tác nhân SYSTEM', async () => {
    jest.useFakeTimers().setSystemTime(atMinute(15));
    const { booking, bookings, repairs, setPending, client: tx, audit, outbox } = setup();
    setPending();
    await expect(repairs.expirePending('booking', 'quote', atMinute(14))).resolves.toBe(false);
    await expect(repairs.decide('booking', 'customer', 'quote', true)).rejects.toMatchObject({
      code: 'BOOKING_GUARD_FAILED',
    });
    expect(bookings.setQuoteDecision).not.toHaveBeenCalled();
    // Phân biệt đồng hồ của job với giờ hệ thống.
    jest.setSystemTime(atMinute(17));
    await expect(repairs.expirePending('booking', 'quote', atMinute(15))).resolves.toBe(true);
    await expect(repairs.expirePending('booking', 'quote', atMinute(16))).resolves.toBe(false);
    expect(booking).toMatchObject({ subtotal: 150_000, total: 165_000, version: 2 });
    expect(bookings.setQuoteDecision).toHaveBeenCalledTimes(1);
    expect(bookings.setQuoteDecision).toHaveBeenCalledWith('quote', false, atMinute(15), tx);
    expect(bookings.updateBookingForQuote).toHaveBeenCalledWith('booking', null, tx);
    expect(bookings.addStatusHistory).toHaveBeenCalledWith(
      expect.objectContaining({ actorRole: 'SYSTEM', actorId: null }),
      tx,
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'booking.quote_decided',
        actorRole: null,
        metadata: expect.objectContaining({ actorRole: 'SYSTEM' }),
      }),
      tx,
    );
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(tx, expect.anything());
    expect(bookings.decisions.emit).toHaveBeenCalledTimes(1);
    expect(bookings.decisions.emit).toHaveBeenCalledWith('quote');
  });

  it('kết thúc chờ khi worker khác tiến trình đã quyết định trong DB', async () => {
    jest.useFakeTimers();
    const decisions = new EventEmitter();
    const isQuotePending = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const query = new BookingQueryService(
      ...([{ decisions, isQuotePending }, {}, {}] as unknown as ConstructorParameters<
        typeof BookingQueryService
      >),
    );
    const resolved = jest.fn();
    const wait = query.waitForDecision('quote', 'booking').then(resolved);
    await jest.advanceTimersByTimeAsync(1000);
    expect(resolved).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1000);
    expect(resolved).toHaveBeenCalledTimes(1);
    await wait;
    expect(decisions.listenerCount('quote')).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });
});
