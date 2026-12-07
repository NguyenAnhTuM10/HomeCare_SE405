/**
 * E2E HC-33 gọi HTTP thật và đối chiếu dữ liệu đã commit trong PostgreSQL.
 * Thay port địa chỉ bằng fake theo chủ sở hữu, dành một ca riêng cho adapter mặc định.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { bookingCreatedSchema, type BookingDetail, type QuoteResponse } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { PrismaService } from '../src/common/prisma/prisma.service';
import {
  OWNED_ADDRESS_PORT,
  type OwnedAddress,
  type OwnedAddressPort,
} from '../src/modules/booking/client/owned-address.port';
import { TokenService } from '../src/modules/identity';

const API = '/api/v1';
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const DURATION_MIN = 75;
const ADD_ON_PRICE = 25_000;
const RACE_GATE_TIMEOUT_MS = 3_000;

async function startApp(addressPort?: OwnedAddressPort) {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (addressPort) builder.overrideProvider(OWNED_ADDRESS_PORT).useValue(addressPort);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.init();
  return app;
}

describe('Booking API (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let ownerId: string;
  let ownerToken: string;
  let otherToken: string;
  let technicianToken: string;
  let serviceId: string;
  let addOnId: string;

  const address: OwnedAddress = {
    id: randomUUID(),
    label: 'Nhà',
    line1: '12 Nguyễn Du',
    ward: 'Bến Nghé',
    district: 'Quận 1',
    city: 'TP. Hồ Chí Minh',
    lat: 10.78,
    lng: 106.7,
  };
  const addresses: OwnedAddressPort = {
    async getOwnedAddress(userId, addressId) {
      return userId === ownerId && addressId === address.id ? address : null;
    },
  };

  const bookingInput = () => ({
    serviceId,
    addressId: address.id,
    scheduledStart: new Date(Date.now() + 4 * HOUR_MS).toISOString(),
  });

  const postBooking = (body: object, key = randomUUID(), token = ownerToken, server = http) =>
    request(server)
      .post(`${API}/bookings`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send(body);

  const createVoucher = () => {
    const now = Date.now();
    return prisma.voucher.create({
      data: {
        code: `HC33-${randomUUID()}`,
        discountType: 'FIXED',
        value: 30_000,
        startsAt: new Date(now - DAY_MS),
        endsAt: new Date(now + DAY_MS),
        usageLimit: 1,
      },
    });
  };

  beforeAll(async () => {
    app = await startApp(addresses);
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    const tokens = app.get(TokenService);

    // Dữ liệu độc lập seed, JWT thật vẫn đi qua guard kiểm vai trò ở cả hai route.
    const createActor = async (role: 'CUSTOMER' | 'TECHNICIAN') => {
      const { id } = await prisma.user.create({
        data: {
          email: `hc33-${randomUUID()}@example.com`,
          fullName: 'Người dùng kiểm thử booking',
          passwordHash: 'not-used',
          role,
        },
      });
      return { id, token: await tokens.signAccessToken({ id, role }, randomUUID()) };
    };
    const owner = await createActor('CUSTOMER');
    ownerId = owner.id;
    ownerToken = owner.token;
    otherToken = (await createActor('CUSTOMER')).token;
    technicianToken = (await createActor('TECHNICIAN')).token;

    const service = await prisma.service.create({
      data: {
        code: `hc33-${randomUUID()}`,
        domain: 'CLEANING',
        title: 'Vệ sinh kiểm thử booking',
        description: 'Mô tả',
        basePrice: 180_000,
        durationMin: DURATION_MIN,
      },
    });
    serviceId = service.id;
    addOnId = (
      await prisma.addOn.create({
        data: { code: `hc33-${randomUUID()}`, label: 'Vệ sinh kính', price: ADD_ON_PRICE },
      })
    ).id;
    // Báo giá cần đủ 4 khóa cấu hình phí (catalog.mapper.toPricingSettings); DB test không chạy seed nên
    // suite tự upsert, cùng giá trị với quote.e2e-spec để hai suite chạy theo thứ tự nào cũng ra cùng số.
    const pricingSettings = {
      PLATFORM_FEE: 15_000,
      REPAIR_DIAGNOSTIC_FEE: 100_000,
      REPAIR_WARRANTY_RATE_BP: 800,
      REPAIR_WARRANTY_DAYS: 14,
    } as const;
    for (const [key, value] of Object.entries(pricingSettings) as Array<
      [keyof typeof pricingSettings, number]
    >) {
      await prisma.catalogSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value },
      });
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  // CLAUDE.md quy tắc 5: thiếu key bị chặn trước khi chạy lệnh tạo booking.
  it('requires Idempotency-Key on POST /bookings', async () => {
    const res = await request(http)
      .post(`${API}/bookings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(bookingInput())
      .expect(400);
    expect(res.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  // Schema strict chặn từng trường ảnh hưởng giá, trạng thái, chủ sở hữu và thanh toán.
  it.each([
    { total: 1 },
    { price: 1 },
    { status: 'COMPLETED' },
    { customerId: randomUUID() },
    { paymentMethod: 'CASH' },
  ])('rejects extra booking fields %j', async (extra) => {
    const res = await postBooking({ ...bookingInput(), ...extra }).expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  // Mục 5.1: giờ đặt dưới 2 giờ bị Policy từ chối ở HTTP.
  it('rejects booking less than two hours in advance', async () => {
    const res = await postBooking({
      ...bookingInput(),
      scheduledStart: new Date(Date.now() + HOUR_MS).toISOString(),
    }).expect(400);
    expect(res.body.code).toBe('BOOKING_TIME_INVALID');
  });

  // Port trả null cho địa chỉ thuộc khách khác và id không tồn tại, cả hai cùng trả 404 chống dò id.
  it('hides whether an address belongs to a different customer', async () => {
    const otherAddress = await postBooking(bookingInput(), randomUUID(), otherToken).expect(404);
    const missingAddress = await postBooking({ ...bookingInput(), addressId: randomUUID() }).expect(
      404,
    );
    expect(otherAddress.body.code).toBe('NOT_FOUND');
    expect(otherAddress.body.message).toBe(missingAddress.body.message);
  });

  // Giá giống POST /quotes, thời lượng từ catalog. BKG-2: mọi snapshot và lượt voucher cùng commit.
  it('persists quoted prices, initial history, audit, outbox and voucher use in a successful create', async () => {
    const voucher = await createVoucher();
    const quoteInput = { serviceId, addOnIds: [addOnId], voucherCode: voucher.code };
    const quoteRes = await request(http)
      .post(`${API}/quotes`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(quoteInput)
      .expect(200);
    const quote = quoteRes.body as QuoteResponse;
    expect(quoteRes.body).not.toHaveProperty('booking');

    const input = {
      ...bookingInput(),
      ...quoteInput,
      preferredTechnicianId: randomUUID(),
      note: '  Mang thang  ',
    };
    const res = await postBooking(input).expect(201);
    const detail = res.body as BookingDetail;
    const scheduledEnd = new Date(
      Date.parse(input.scheduledStart) + DURATION_MIN * MINUTE_MS,
    ).toISOString();
    expect(detail).toMatchObject({
      status: 'PENDING_DISPATCH',
      paymentStatus: 'UNPAID',
      service: { id: serviceId, title: 'Vệ sinh kiểm thử booking', domain: 'CLEANING' },
      scheduledStart: input.scheduledStart,
      scheduledEnd,
      addressSnapshot: address,
      addOns: [{ addOnId, price: ADD_ON_PRICE }],
      serviceAmount: quote.serviceAmount,
      platformFee: quote.platformFee,
      discount: quote.discount,
      total: quote.total,
      voucherCode: voucher.code,
      note: 'Mang thang',
    });
    expect(detail.code).toMatch(/^HC-\d{6}-[0-9A-HJKMNP-TV-Z]{12}$/);

    const row = await prisma.booking.findUniqueOrThrow({
      where: { id: detail.id },
      include: { addOns: true, statusHistory: true },
    });
    expect(row).toMatchObject({
      customerId: ownerId,
      preferredTechnicianId: input.preferredTechnicianId,
      paymentMethod: null,
      subtotal: quote.serviceAmount,
      addOnTotal: ADD_ON_PRICE,
      total: quote.total,
      lat: address.lat,
      lng: address.lng,
    });
    expect(row.addOns).toMatchObject([{ addOnId, price: ADD_ON_PRICE }]);
    expect(row.statusHistory).toMatchObject([
      { from: null, to: 'PENDING_DISPATCH', actorId: ownerId, actorRole: 'CUSTOMER' },
    ]);
    expect(
      await prisma.auditLog.findMany({ where: { action: 'booking.created', entityId: detail.id } }),
    ).toMatchObject([{ entityType: 'booking', actorId: ownerId, actorRole: 'CUSTOMER' }]);
    const events = await prisma.outboxEvent.findMany({
      where: { type: 'booking.created', aggregateId: detail.id },
    });
    expect(events).toHaveLength(1);
    expect(bookingCreatedSchema.parse(events[0]!.payload)).toEqual({
      bookingId: detail.id,
      customerId: ownerId,
      serviceId,
      scheduledStart: input.scheduledStart,
      scheduledEnd,
      preferredTechnicianId: input.preferredTechnicianId,
    });
    expect(await prisma.voucher.findUniqueOrThrow({ where: { id: voucher.id } })).toMatchObject({
      usedCount: 1,
    });
  });

  // Giữ cả hai yêu cầu sau khi báo giá để buộc chúng tranh cùng lượt ở UPDATE có điều kiện.
  it('allows only one concurrent create to reserve the last voucher use', async () => {
    const voucher = await createVoucher();
    const input = { ...bookingInput(), voucherCode: voucher.code };
    const getAddress = addresses.getOwnedAddress;
    let releaseGate = () => {};
    const bothQuoted = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const timeout = setTimeout(releaseGate, RACE_GATE_TIMEOUT_MS);
    const lookup = jest
      .spyOn(addresses, 'getOwnedAddress')
      .mockImplementation(async (userId, addressId) => {
        if (lookup.mock.calls.length === 2) releaseGate();
        await bothQuoted;
        return getAddress(userId, addressId);
      });

    try {
      const responses = await Promise.all([postBooking(input), postBooking(input)]);
      expect(lookup).toHaveBeenCalledTimes(2);
      expect(responses.map(({ status }) => status).sort()).toEqual([201, 400]);
      expect(responses.find(({ status }) => status === 400)?.body.code).toBe('VOUCHER_INVALID');
    } finally {
      clearTimeout(timeout);
      lookup.mockRestore();
    }

    expect(await prisma.booking.count({ where: { voucherCode: voucher.code } })).toBe(1);
    expect(await prisma.voucher.findUniqueOrThrow({ where: { id: voucher.id } })).toMatchObject({
      usedCount: 1,
    });
  });

  // Làm outbox lỗi sau khi giữ voucher và ghi audit để kiểm PostgreSQL hoàn tác, cùng key có thể thử lại.
  it('rolls back the voucher hold and booking writes when outbox enqueue fails', async () => {
    const voucher = await createVoucher();
    const input = { ...bookingInput(), addOnIds: [addOnId], voucherCode: voucher.code };
    const key = randomUUID();
    const enqueue = jest
      .spyOn(app.get(OutboxService), 'enqueue')
      .mockRejectedValueOnce(new Error('Lỗi outbox kiểm thử'));

    try {
      await postBooking(input, key).expect(500);
      expect(enqueue).toHaveBeenCalledTimes(1);
      const bookingId = enqueue.mock.calls[0]![1].aggregateId;
      expect(await prisma.booking.count({ where: { id: bookingId } })).toBe(0);
      expect(await prisma.bookingAddOn.count({ where: { bookingId } })).toBe(0);
      expect(await prisma.bookingStatusHistory.count({ where: { bookingId } })).toBe(0);
      expect(await prisma.auditLog.count({ where: { entityId: bookingId } })).toBe(0);
      expect(await prisma.outboxEvent.count({ where: { aggregateId: bookingId } })).toBe(0);
      expect(await prisma.voucher.findUniqueOrThrow({ where: { id: voucher.id } })).toMatchObject({
        usedCount: 0,
      });
    } finally {
      enqueue.mockRestore();
    }

    await postBooking(input, key).expect(201);
    expect(await prisma.voucher.findUniqueOrThrow({ where: { id: voucher.id } })).toMatchObject({
      usedCount: 1,
    });
  });

  // Cùng key phát lại 201 và body nguyên vẹn, kể cả voucher đã hết lượt do lần tạo đầu tiên.
  it('replays the first booking response without creating a second booking', async () => {
    const voucher = await createVoucher();
    const input = { ...bookingInput(), voucherCode: voucher.code };
    const key = randomUUID();
    const first = await postBooking(input, key).expect(201);
    const replay = await postBooking(input, key).expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(first.body);
    expect(await prisma.booking.count({ where: { voucherCode: voucher.code } })).toBe(1);
  });

  // Chỉ chủ sở hữu đọc được snapshot; khách khác nhận 404, sai vai trò 403, vô danh 401.
  it('enforces role and ownership for booking detail', async () => {
    const created = await postBooking({ ...bookingInput(), addOnIds: [addOnId] }).expect(201);
    const path = `${API}/bookings/${(created.body as BookingDetail).id}`;
    const get = (token: string) => request(http).get(path).set('Authorization', `Bearer ${token}`);
    const owner = await get(ownerToken).expect(200);
    expect(owner.body).toEqual(created.body);
    expect((await get(otherToken).expect(404)).body.code).toBe('NOT_FOUND');
    expect((await get(technicianToken).expect(403)).body.code).toBe('FORBIDDEN');
    expect((await request(http).get(path).expect(401)).body.code).toBe('UNAUTHENTICATED');
  });

  // Dùng provider mặc định để kiểm HC-21 chưa nối thì trả 503 ở một yêu cầu đặt hợp lệ.
  it('returns 503 with the unwired profile adapter', async () => {
    const defaultApp = await startApp();
    try {
      const res = await postBooking(
        bookingInput(),
        randomUUID(),
        ownerToken,
        defaultApp.getHttpServer() as Server,
      ).expect(503);
      expect(res.body.code).toBe('DEPENDENCY_UNAVAILABLE');
    } finally {
      await defaultApp.close();
    }
  });
});
