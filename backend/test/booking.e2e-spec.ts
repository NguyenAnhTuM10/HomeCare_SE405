/**
 * E2E HC-33 kiểm tạo, chi tiết và phân trang lịch qua HTTP với PostgreSQL.
 * Ca tạo dùng port địa chỉ giả theo chủ sở hữu và kiểm riêng adapter mặc định.
 * HC-121: kiểm phiên bản checklist chốt lúc đặt và quyền đọc checklist (chống IDOR).
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  bookingChecklistResponseSchema,
  bookingCreatedSchema,
  mobileDebtPaymentReturnUrl,
  signVnpParams,
  type BookingDetail,
  type BookingListItem,
  type BookingListResponse,
  type BookingStatus,
  type ListBookingsQuery,
  type QuoteResponse,
} from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import type { Job, Queue } from 'bullmq';
import { BookingTransitionService } from '../src/modules/booking';
import { DispatchHandler, DispatchProcessor } from '../src/modules/dispatch';

import { configureApp } from '../src/bootstrap';
import sharp from 'sharp';
import { StorageService } from '../src/infra/storage';
import { AppConfig } from '../src/common/config/app-config';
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
  let otherId: string;
  let otherToken: string;
  let technicianToken: string;
  let technicianId: string;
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

  // Người dùng độc lập với seed và có JWT thật để test qua guard kiểm vai trò.
  async function createActor(role: 'CUSTOMER' | 'ADMIN' | 'TECHNICIAN') {
    const { id } = await prisma.user.create({
      data: {
        email: `hc33-${randomUUID()}@example.com`,
        fullName: 'Người dùng kiểm thử booking',
        passwordHash: 'not-used',
        role,
      },
    });
    const tokens = app.get(TokenService);
    return { id, token: await tokens.signAccessToken({ id, role }, randomUUID()) };
  }

  beforeAll(async () => {
    app = await startApp(addresses);
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    const owner = await createActor('CUSTOMER');
    ownerId = owner.id;
    ownerToken = owner.token;
    const other = await createActor('CUSTOMER');
    otherId = other.id;
    otherToken = other.token;
    const technician = await createActor('TECHNICIAN');
    technicianId = technician.id;
    technicianToken = technician.token;
    await prisma.technicianProfile.create({
      data: { userId: technicianId, skills: ['CLEANING'], serviceAreas: [] },
    });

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

  describe('GET /bookings/:id/checklist', () => {
    const getChecklist = (bookingId: string, token: string) =>
      request(http)
        .get(`${API}/bookings/${bookingId}/checklist`)
        .set('Authorization', `Bearer ${token}`);

    // Hai lượt đặt cùng dịch vụ phải giữ đúng phiên bản, kể cả khi đọc lại lịch cũ sau khi thêm mẫu.
    it('snapshots the latest template and keeps the previous version readable', async () => {
      const service = await prisma.service.create({
        data: {
          code: `hc121-${randomUUID()}`,
          domain: 'CLEANING',
          title: 'Vệ sinh có checklist',
          description: 'Dịch vụ kiểm thử phiên bản checklist',
          basePrice: 180_000,
          durationMin: DURATION_MIN,
        },
      });
      const firstItems = [
        { code: 'floor', label: 'Lau sàn', required: true, sortOrder: 10 },
        { code: 'window', label: 'Lau cửa kính', required: false, sortOrder: 20 },
      ];
      const secondItems = [
        { code: 'floor', label: 'Hút bụi và lau sàn', required: true, sortOrder: 10 },
      ];
      const firstTemplate = await prisma.checklistTemplate.create({
        data: { serviceId: service.id, version: 1, items: { create: [...firstItems].reverse() } },
      });
      const input = { ...bookingInput(), serviceId: service.id };
      const first = await postBooking(input).expect(201);
      expect(
        await prisma.booking.findUniqueOrThrow({ where: { id: first.body.id } }),
      ).toMatchObject({ checklistTemplateId: firstTemplate.id });

      const secondTemplate = await prisma.checklistTemplate.create({
        data: { serviceId: service.id, version: 2, items: { create: secondItems } },
      });
      const second = await postBooking(input).expect(201);
      expect(
        await prisma.booking.findUniqueOrThrow({ where: { id: second.body.id } }),
      ).toMatchObject({ checklistTemplateId: secondTemplate.id });
      const oldChecklist = await getChecklist(first.body.id, ownerToken).expect(200);
      expect(bookingChecklistResponseSchema.parse(oldChecklist.body)).toEqual({
        templateId: firstTemplate.id,
        version: 1,
        items: firstItems,
      });
      const newChecklist = await getChecklist(second.body.id, ownerToken).expect(200);
      expect(bookingChecklistResponseSchema.parse(newChecklist.body)).toEqual({
        templateId: secondTemplate.id,
        version: 2,
        items: secondItems,
      });
    });

    // Lịch có người được gán vẫn trả 404 giống lịch không tồn tại cho khách và KTV ngoài lịch.
    it('allows the owner, assigned technician and admin to read the checklist', async () => {
      const booking = await postBooking(bookingInput()).expect(201);
      const { id } = booking.body as BookingDetail;
      const [admin, unassigned] = await Promise.all([
        createActor('ADMIN'),
        createActor('TECHNICIAN'),
      ]);
      await prisma.booking.update({ where: { id }, data: { technicianId } });

      for (const token of [ownerToken, technicianToken, admin.token]) {
        await getChecklist(id, token).expect(200);
      }
      for (const token of [otherToken, unassigned.token]) {
        const denied = await getChecklist(id, token).expect(404);
        const missing = await getChecklist(randomUUID(), token).expect(404);
        expect(denied.body.code).toBe('NOT_FOUND');
        expect(denied.body.message).toBe(missing.body.message);
      }
      const anonymous = await request(http).get(`${API}/bookings/${id}/checklist`).expect(401);
      expect(anonymous.body.code).toBe('UNAUTHENTICATED');
    });

    // Dịch vụ chưa có mẫu vẫn đặt được lịch và trả cấu trúc rỗng theo hợp đồng.
    it('returns an empty checklist when no template was available at booking', async () => {
      const booking = await postBooking(bookingInput()).expect(201);
      const { id } = booking.body as BookingDetail;
      expect(await prisma.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
        checklistTemplateId: null,
      });
      const checklist = await getChecklist(id, ownerToken).expect(200);
      expect(bookingChecklistResponseSchema.parse(checklist.body)).toEqual({
        templateId: null,
        version: null,
        items: [],
      });
    });
  });

  it('blocks new bookings for a reported debt and permits them after a signed gateway IPN', async () => {
    const booking = await prisma.booking.create({
      data: {
        code: `HC106-${randomUUID()}`,
        customerId: ownerId,
        serviceId,
        addressSnapshot: {},
        lat: 10.78,
        lng: 106.7,
        scheduledStart: new Date(Date.now() - 28 * HOUR_MS),
        scheduledEnd: new Date(Date.now() - 27 * HOUR_MS),
        subtotal: 180_000,
        platformFee: 15_000,
        total: 195_000,
        status: 'WORK_DONE',
        paymentStatus: 'UNPAID',
        technicianId,
        statusHistory: {
          create: { to: 'WORK_DONE', createdAt: new Date(Date.now() - 25 * HOUR_MS) },
        },
      },
    });
    const reportable = await request(http)
      .get(`${API}/payments/debts/reportable`)
      .set('Authorization', `Bearer ${technicianToken}`)
      .expect(200);
    expect(reportable.body.bookings).toEqual(
      expect.arrayContaining([expect.objectContaining({ bookingId: booking.id, total: 195_000 })]),
    );
    const unassigned = await createActor('TECHNICIAN');
    await request(http)
      .post(`${API}/payments/debts/uncollected`)
      .set('Authorization', `Bearer ${unassigned.token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId: booking.id })
      .expect(404);
    await request(http)
      .get(`${API}/payments/debts/reportable`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(403);
    const reported = await request(http)
      .post(`${API}/payments/debts/uncollected`)
      .set('Authorization', `Bearer ${technicianToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId: booking.id })
      .expect(201);
    expect(reported.body).toMatchObject({
      bookingId: booking.id,
      kind: 'UNPAID_SERVICE',
      amount: 195_000,
      status: 'OPEN',
    });
    expect((await postBooking(bookingInput()).expect(409)).body.code).toBe('CUSTOMER_DEBT_OVERDUE');
    const listed = await request(http)
      .get(`${API}/payments/debts/me`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(listed.body.debts).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: reported.body.id })]),
    );
    await request(http)
      .post(`${API}/payments/debts/${reported.body.id}/checkout`)
      .set('Authorization', `Bearer ${otherToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(404);
    await request(http)
      .post(`${API}/payments/debts/${reported.body.id}/checkout`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 1 })
      .expect(400);
    const checkout = await request(http)
      .post(`${API}/payments/debts/${reported.body.id}/checkout`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ returnTo: 'MOBILE' })
      .expect(201);
    const url = new URL(checkout.body.paymentUrl as string);
    expect(url.searchParams.get('vnp_ReturnUrl')).toBe(
      mobileDebtPaymentReturnUrl(reported.body.id),
    );
    const config = app.get(AppConfig);
    const callback = {
      vnp_TmnCode: url.searchParams.get('vnp_TmnCode')!,
      vnp_TxnRef: url.searchParams.get('vnp_TxnRef')!,
      vnp_Amount: url.searchParams.get('vnp_Amount')!,
      vnp_OrderInfo: url.searchParams.get('vnp_OrderInfo')!,
      vnp_PayDate: '20261212000000',
      vnp_TransactionNo: '106000001',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_BankCode: 'NCB',
      vnp_CardType: 'ATM',
    };
    const signed = {
      ...callback,
      vnp_SecureHash: signVnpParams(callback, config.get('VNPAY_HASH_SECRET')),
    };
    expect(
      (
        await request(http)
          .get(`${API}/payments/vnpay/ipn`)
          .query(new URLSearchParams(signed).toString())
          .expect(200)
      ).body.RspCode,
    ).toBe('00');
    expect(
      (
        await request(http)
          .get(`${API}/payments/vnpay/ipn`)
          .query(new URLSearchParams(signed).toString())
          .expect(200)
      ).body.RspCode,
    ).toBe('02');
    expect(
      await prisma.outboxEvent.count({
        where: { type: 'customer_debt.paid', aggregateId: reported.body.id },
      }),
    ).toBe(1);
    expect(
      (await prisma.customerDebt.findUniqueOrThrow({ where: { id: reported.body.id } })).status,
    ).toBe('PAID');
    expect(
      (
        await request(http)
          .get(`${API}/payments/debts/me`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .expect(200)
      ).body.debts,
    ).toEqual([]);
    await postBooking(bookingInput()).expect(201);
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

  it('HC-49 restricts tracking and real history to the booking customer', async () => {
    const { body } = await postBooking(bookingInput()).expect(201);
    const read = () => request(http).get(API + '/bookings/' + body.id + '/tracking');
    expect((await read().expect(401)).body.code).toBe('UNAUTHENTICATED');
    expect(
      (
        await read()
          .set('Authorization', 'Bearer ' + technicianToken)
          .expect(403)
      ).body.code,
    ).toBe('FORBIDDEN');
    expect(
      (
        await read()
          .set('Authorization', 'Bearer ' + otherToken)
          .expect(404)
      ).body.code,
    ).toBe('NOT_FOUND');
    await request(http)
      .get(API + '/bookings/bad-id/tracking')
      .set('Authorization', 'Bearer ' + ownerToken)
      .expect(400);
    const result = await read()
      .set('Authorization', 'Bearer ' + ownerToken)
      .expect(200);
    expect(result.body).toMatchObject({
      location: null,
      history: [{ status: 'PENDING_DISPATCH', at: expect.any(String) }],
    });
  });

  // HC-50: gắn lịch với thiết bị của chính khách; thiết bị người khác trả 404 (IDOR).
  it('links a booking to the customer’s own device and hides another customer’s device', async () => {
    const own = await prisma.device.create({
      data: {
        userId: ownerId,
        name: 'Máy lạnh nhà',
        type: 'Máy lạnh',
        brand: 'Daikin',
        room: 'Khách',
      },
    });
    const foreign = await prisma.device.create({
      data: {
        userId: otherId,
        name: 'Máy lạnh khác',
        type: 'Máy lạnh',
        brand: 'Daikin',
        room: 'Khách',
      },
    });

    const created = await postBooking({ ...bookingInput(), deviceId: own.id }).expect(201);
    expect((created.body as BookingDetail).deviceId).toBe(own.id);

    const rejected = await postBooking({ ...bookingInput(), deviceId: foreign.id }).expect(404);
    expect(rejected.body.code).toBe('NOT_FOUND');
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
      preferredTechnicianId: null,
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
      preferredTechnicianId: null,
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
      .mockImplementation(async (userId, addressId, tx) => {
        if (lookup.mock.calls.length === 2) releaseGate();
        await bothQuoted;
        return getAddress(userId, addressId, tx);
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

  it('includes the assigned technician name only for the booking owner', async () => {
    const created = await postBooking(bookingInput()).expect(201);
    const id = (created.body as BookingDetail).id;
    await prisma.booking.update({ where: { id }, data: { status: 'ASSIGNED', technicianId } });
    const path = `${API}/bookings/${id}`;
    const owner = await request(http)
      .get(path)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(owner.body.technician).toEqual({
      id: technicianId,
      name: 'Người dùng kiểm thử booking',
    });
    expect(owner.body.technician).not.toHaveProperty('email');
    expect(
      (await request(http).get(path).set('Authorization', `Bearer ${otherToken}`).expect(404)).body
        .code,
    ).toBe('NOT_FOUND');
  });

  describe('GET /bookings', () => {
    type Tab = ListBookingsQuery['tab'];
    let listOwnerToken: string;
    let foreignBookingId: string;
    let expectedIds: Record<Tab, string[]>;
    let expectedPreview: BookingListItem;

    const getBookings = (query: Record<string, string | number> = {}, token = listOwnerToken) =>
      request(http).get(`${API}/bookings`).set('Authorization', `Bearer ${token}`).query(query);

    beforeAll(async () => {
      // Khách riêng giữ bộ dữ liệu danh sách độc lập với các ca POST; ghi thẳng đủ 8 trạng thái (mục 4).
      const owner = await createActor('CUSTOMER');
      listOwnerToken = owner.token;
      const firstSlot = Date.parse('2027-01-01T08:00:00Z');
      const seed = (status: BookingStatus, hours: number, customerId = owner.id) => {
        const start = firstSlot + hours * HOUR_MS;
        return prisma.booking.create({
          data: {
            code: `HC33-LIST-${randomUUID()}`,
            customerId,
            serviceId,
            status,
            paymentStatus: status === 'COMPLETED' ? 'PAID' : 'UNPAID',
            scheduledStart: new Date(start),
            scheduledEnd: new Date(start + DURATION_MIN * MINUTE_MS),
            addressSnapshot: { ...address },
            lat: address.lat,
            lng: address.lng,
            subtotal: 180_000,
            total: 195_000,
          },
        });
      };

      // Cặp trùng giờ nằm qua ranh giới trang ở cả hai chiều; lịch khách khác nằm trong tab mặc định.
      const [pending, assigned, upcomingLater, enRoute, arrived, inProgress, workDone] =
        await Promise.all([
          seed('PENDING_DISPATCH', 0),
          seed('ASSIGNED', 0),
          seed('PENDING_DISPATCH', 1),
          seed('EN_ROUTE', 3),
          seed('ARRIVED', 0),
          seed('IN_PROGRESS', 2),
          seed('WORK_DONE', 1),
        ]);
      const [olderDone, laterDone, sameSlotDone, olderCancelled, laterCancelled, foreign] =
        await Promise.all([
          seed('COMPLETED', 0),
          seed('COMPLETED', 2),
          seed('COMPLETED', 2),
          seed('CANCELLED', 0),
          seed('CANCELLED', 2),
          seed('ASSIGNED', 0, otherId),
        ]);

      expectedIds = {
        upcoming: [...[pending.id, assigned.id].sort(), upcomingLater.id],
        active: [arrived.id, workDone.id, inProgress.id, enRoute.id],
        done: [...[laterDone.id, sameSlotDone.id].sort().reverse(), olderDone.id],
        cancelled: [laterCancelled.id, olderCancelled.id],
      };
      foreignBookingId = foreign.id;
      expectedPreview = {
        id: pending.id,
        code: pending.code,
        status: 'PENDING_DISPATCH',
        paymentStatus: 'UNPAID',
        service: { id: serviceId, title: 'Vệ sinh kiểm thử booking', domain: 'CLEANING' },
        scheduledStart: pending.scheduledStart.toISOString(),
        scheduledEnd: pending.scheduledEnd.toISOString(),
        address: { label: address.label, line1: address.line1 },
        total: 195_000,
        createdAt: pending.createdAt.toISOString(),
      };
    });

    // Mặc định là Sắp tới, và thẻ lịch chỉ công bố trường trong hợp đồng HC-91.
    it('defaults to upcoming and returns the list item contract', async () => {
      const response = await getBookings().expect(200);
      const { items, nextCursor } = response.body as BookingListResponse;
      expect(items.map(({ id }) => id)).toEqual(expectedIds.upcoming);
      expect(items.find(({ id }) => id === expectedPreview.id)).toEqual(expectedPreview);
      expect(nextCursor).toBeNull();
    });

    // Kiểm đúng tập lịch của khách và thứ tự theo giờ của từng tab, kể cả WORK_DONE ở active (ADR-0009).
    it.each<Tab>(['upcoming', 'active', 'done', 'cancelled'])(
      'filters and sorts %s',
      async (tab) => {
        const response = await getBookings({ tab }).expect(200);
        const { items, nextCursor } = response.body as BookingListResponse;
        expect(items.map(({ id }) => id)).toEqual(expectedIds[tab]);
        expect(nextCursor).toBeNull();
      },
    );

    // Mỗi trang một lịch để buộc keyset đi qua cặp trùng giờ mà không bỏ sót hoặc lặp ID.
    it.each<Tab>(['upcoming', 'done'])(
      'walks all %s pages across equal start times',
      async (tab) => {
        const ids = expectedIds[tab];
        let cursor: string | null = null;

        for (const [index, id] of ids.entries()) {
          const response = await getBookings({
            tab,
            limit: 1,
            ...(cursor ? { cursor } : {}),
          }).expect(200);
          const page = response.body as BookingListResponse;
          expect(page.items.map((item) => item.id)).toEqual([id]);
          expect(page.nextCursor).toBe(index + 1 < ids.length ? id : null);
          cursor = page.nextCursor;
        }

        const tail = await getBookings({ tab, cursor: ids[ids.length - 1] }).expect(200);
        expect(tail.body).toEqual({ items: [], nextCursor: null });
      },
    );

    // Chống IDOR: cursor khác chủ, khác tab và không tồn tại cho cùng phản hồi lỗi.
    it('rejects out-of-scope cursors without revealing why', async () => {
      const cursors = [foreignBookingId, expectedIds.done[0], randomUUID()];
      for (const cursor of cursors) {
        const res = await getBookings({ cursor }).expect(400);
        expect(res.body).toMatchObject({
          code: 'VALIDATION_FAILED',
          message: 'Vị trí phân trang không hợp lệ',
        });
        expect(res.body).not.toHaveProperty('items');
      }
    });

    // CLAUDE.md quy tắc 3: route chỉ mở cho khách đã xác thực.
    it('requires a customer token', async () => {
      expect((await getBookings({}, technicianToken).expect(403)).body.code).toBe('FORBIDDEN');
      expect((await request(http).get(`${API}/bookings`).expect(401)).body.code).toBe(
        'UNAUTHENTICATED',
      );
    });

    // Schema strict chặn tab lạ, limit ngoài biên, cursor sai định dạng và tham số ngoài hợp đồng.
    it.each<Record<string, string | number>>([
      { tab: 'unknown' },
      { limit: 0 },
      { limit: 51 },
      { cursor: 'invalid' },
      { customerId: randomUUID() },
    ])('rejects invalid query %j', async (query) => {
      const res = await getBookings(query).expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  it.each([true, false])(
    'books repair and enforces quote ownership (approval %s)',
    async (approve) => {
      const defaultApp = await startApp();
      try {
        const server = defaultApp.getHttpServer() as Server;
        const repair = await prisma.service.create({
          data: {
            code: `hc37-${randomUUID()}`,
            domain: 'REPAIR',
            title: 'Sửa chữa kiểm thử booking',
            description: 'Mô tả',
            durationMin: 60,
            basePrice: 990_000,
          },
        });
        const urgency = await prisma.repairUrgency.create({
          data: {
            code: `hc37-${randomUUID()}`,
            label: 'Khẩn cấp',
            etaLabel: '60 phút',
            fee: 40_000,
          },
        });
        const { label, line1, ward, district, city, lat, lng } = address;
        const saved = await request(server)
          .post(`${API}/addresses`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ label, line1, ward, district, city, lat, lng })
          .expect(201);
        const quoteInput = { serviceId: repair.id, urgencyId: urgency.id };
        const { body: quote } = await request(server)
          .post(`${API}/quotes`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send(quoteInput)
          .expect(200);
        expect(quote).toMatchObject({ domain: 'REPAIR', note: expect.any(String) });
        const input = { ...bookingInput(), ...quoteInput, addressId: saved.body.id };

        const wrongOwner = await postBooking(input, randomUUID(), otherToken, server).expect(404);
        expect(wrongOwner.body.code).toBe('NOT_FOUND');
        const wrongRole = await postBooking(input, randomUUID(), technicianToken, server).expect(
          403,
        );
        expect(wrongRole.body.code).toBe('FORBIDDEN');

        const key = randomUUID();
        const result = await postBooking(input, key, ownerToken, server).expect(201);
        expect(result.body).toMatchObject({
          status: 'PENDING_DISPATCH',
          service: { id: repair.id, domain: 'REPAIR' },
          addressSnapshot: { id: input.addressId, line1, lat, lng },
          total: quote.total,
        });
        const replay = await postBooking(input, key, ownerToken, server).expect(201);
        expect(replay.headers['idempotent-replayed']).toBe('true');
        expect(replay.body).toEqual(result.body);
        const id = result.body.id;
        await prisma.booking.update({
          where: { id },
          data: {
            status: 'ARRIVED',
            technicianId,
            scheduledStart: new Date(Date.now() + (approve ? 80 : 81) * DAY_MS),
            scheduledEnd: new Date(Date.now() + (approve ? 80 : 81) * DAY_MS + HOUR_MS),
          },
        });
        const code = randomUUID();
        await prisma.repairItem.create({
          data: { code, title: 'Ổ cắm', minimum: 10000, maximum: 50000 },
        });
        const url = API + '/bookings/' + id + '/quotes';
        const post = (path: string, token: string, body: object) =>
          request(server)
            .post(path)
            .set('Authorization', 'Bearer ' + token)
            .set('Idempotency-Key', randomUUID())
            .send(body);
        const start = () =>
          request(server)
            .put(API + '/technician/jobs/' + id + '/status')
            .set('Authorization', 'Bearer ' + technicianToken)
            .send({ to: 'IN_PROGRESS' });
        jest
          .spyOn(defaultApp.get(StorageService), 'head')
          .mockResolvedValue({ size: 100, contentType: 'image/jpeg' });
        const storage = defaultApp.get(StorageService);
        const put = jest.spyOn(storage, 'putOnce').mockResolvedValue();
        const bytes = await sharp({
          create: { width: 4, height: 4, channels: 3, background: 'orange' },
        })
          .png()
          .toBuffer();
        const upload = await request(server)
          .post(API + '/bookings/' + id + '/quote-photos')
          .set('Authorization', 'Bearer ' + technicianToken)
          .attach('photo', bytes, 'test.png')
          .expect(201);
        const { photoId } = upload.body;
        jest.spyOn(storage, 'read').mockResolvedValue(put.mock.calls[0]![2]);
        const propose = (price: number) =>
          post(url, technicianToken, {
            lines: [{ code, price }],
            note: 'Hỏng',
            photos: [photoId],
          });
        await propose(50001).expect(409);
        const pending = await propose(50000).expect(201);
        const photoUrl = url + '/' + pending.body.id + '/photos/' + photoId;
        await request(server)
          .get(photoUrl)
          .set('Authorization', 'Bearer ' + otherToken)
          .expect(404);
        await request(server)
          .get(photoUrl)
          .set('Authorization', 'Bearer ' + ownerToken)
          .expect('Content-Type', /jpeg/)
          .expect(200);
        const decide = (qid: string, token: string, approved: boolean) =>
          post(url + '/' + qid + '/decision', token, { approved });
        await decide(pending.body.id, otherToken, true).expect(404);
        await decide(pending.body.id, technicianToken, true).expect(403);
        await start().expect(409);
        await request(server)
          .get(url)
          .set('Authorization', 'Bearer ' + otherToken)
          .expect(404);
        const list = await request(server)
          .get(url)
          .set('Authorization', 'Bearer ' + ownerToken)
          .expect(200);
        expect(list.body[0]).toMatchObject({
          id: pending.body.id,
          approved: null,
          total: quote.total + 50000,
        });
        if (!approve) {
          await decide(pending.body.id, ownerToken, false).expect(200);
          await start().expect(400);
          await post(API + '/bookings/' + id + '/finish-inspection', technicianToken, {
            checkedItems: ['scope', 'result', 'cleanup'],
          }).expect(201);
          expect(await prisma.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
            total: quote.total,
            status: 'WORK_DONE',
          });
          return;
        }
        await decide(pending.body.id, ownerToken, true).expect(200);
        await decide(pending.body.id, ownerToken, true).expect(409);
        await start().expect(200);
        const extra = await propose(10000).expect(201);
        await decide(extra.body.id, ownerToken, false).expect(200);
        expect((await prisma.booking.findUniqueOrThrow({ where: { id } })).total).toBe(
          quote.total + 50000,
        );
      } finally {
        await defaultApp.close();
      }
    },
  );

  it('HC-60 protects the queue, offers first and forces only with a reason', async () => {
    const admin = await createActor('ADMIN'),
      tech = await createActor('TECHNICIAN');
    const area = randomUUID();
    await prisma.technicianProfile.create({
      data: { userId: tech.id, isOnline: true, skills: ['CLEANING'], serviceAreas: [area] },
    });
    const { id } = (await postBooking(bookingInput()).expect(201)).body as BookingDetail;
    await prisma.booking.update({
      where: { id },
      data: { addressSnapshot: { ...address, ward: null, district: area, city: area } },
    });
    const path = API + '/admin/dispatch';
    const auth = 'Bearer ' + admin.token;
    await request(http)
      .get(path)
      .set('Authorization', 'Bearer ' + ownerToken)
      .expect(403);
    await request(http)
      .get(path + '/' + id + '/candidates')
      .set('Authorization', 'Bearer ' + ownerToken)
      .expect(403);
    await request(http).get(path).set('Authorization', auth).expect(200);
    await request(http)
      .get(path + '/' + id + '/candidates')
      .set('Authorization', auth)
      .expect(200);
    const send = (body: object, token = auth) =>
      request(http)
        .put(path + '/' + id)
        .set('Authorization', token)
        .send(body);
    const input = { version: 0, offerId: null, technicianId: tech.id, mode: 'offer' };
    await send(input, 'Bearer ' + tech.token).expect(403);
    await send({ ...input, mode: 'force', reason: ' ' }).expect(400);
    await send(input).expect(204);
    expect((await send(input).expect(409)).body).toMatchObject({
      code: 'BOOKING_VERSION_CONFLICT',
    });
    const offer = await prisma.dispatchOffer.findFirstOrThrow({
      where: { bookingId: id, status: 'PENDING' },
    });
    await send({
      ...input,
      offerId: offer.id,
      mode: 'force',
      reason: 'Đã xác nhận qua điện thoại',
    }).expect(204);
    expect(
      await prisma.bookingStatusHistory.findFirst({ where: { bookingId: id, to: 'ASSIGNED' } }),
    ).toMatchObject({ actorId: admin.id, reason: 'Đã xác nhận qua điện thoại' });
    expect(await prisma.booking.findUnique({ where: { id } })).toMatchObject({
      status: 'ASSIGNED',
      technicianId: tech.id,
      version: 1,
    });
    expect(await prisma.dispatchOffer.count({ where: { bookingId: id, status: 'PENDING' } })).toBe(
      0,
    );
  });
  it('HC-56 checks owner, rotates on decline, expires once, escalates and cancels', async () => {
    const first = await createActor('TECHNICIAN'),
      second = await createActor('TECHNICIAN');
    const area = randomUUID();
    for (const tech of [first, second])
      await prisma.technicianProfile.create({
        data: {
          userId: tech.id,
          isOnline: true,
          skills: ['CLEANING'],
          serviceAreas: [area],
          rating: tech === first ? 5 : 1,
        },
      });
    const result = await postBooking(bookingInput()).expect(201);
    const bookingId = (result.body as BookingDetail).id;
    await prisma.booking.update({
      where: { id: bookingId },
      data: { addressSnapshot: { ...address, ward: null, district: area, city: area } },
    });
    const handler = app.get(DispatchHandler);
    await handler.dispatch(bookingId, 0);
    const pending = () =>
      prisma.dispatchOffer.findFirstOrThrow({ where: { bookingId, status: 'PENDING' } });
    const offer = await pending();
    expect(offer.technicianId).toBe(first.id);
    const decline = (token: string) =>
      request(http)
        .put(API + '/technician/jobs/' + bookingId + '/decline')
        .set('Authorization', 'Bearer ' + token)
        .send({ offerExpiresAt: offer.expiresAt.toISOString() });
    await decline(ownerToken).expect(403);
    expect((await decline(second.token).expect(409)).body).toMatchObject({
      code: 'BOOKING_INVALID_TRANSITION',
    });
    await decline(first.token).expect(204);
    await decline(first.token).expect(409);
    const next = await pending();
    expect(next.technicianId).toBe(second.id);
    await prisma.dispatchOffer.update({
      where: { id: next.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const add = jest.fn().mockResolvedValue({ id: 'test' });
    const processor = new DispatchProcessor(
      { name: 'dispatch', add } as unknown as Queue,
      handler,
      prisma,
      app.get(BookingTransitionService),
    );
    const run = (data: object) =>
      processor.process({
        name: 'dispatch.run',
        attemptsMade: 0,
        data: { bookingId, version: 0, ...data },
      } as Job);
    await processor.offered({
      bookingId,
      version: 0,
      offerId: next.id,
      technicianId: second.id,
      expiresAt: next.expiresAt.toISOString(),
    });
    expect(add).toHaveBeenCalledWith(
      'dispatch.run',
      expect.objectContaining({ kind: 'expire' }),
      expect.objectContaining({ jobId: 'expire.' + next.id, delay: expect.any(Number) }),
    );
    expect(add).toHaveBeenCalledWith(
      'dispatch.run',
      expect.objectContaining({ kind: 'cutoff' }),
      expect.objectContaining({ jobId: 'cutoff.' + bookingId + '.0' }),
    );
    const expire = () =>
      run({
        kind: 'expire',
        offerId: next.id,
        technicianId: second.id,
        expiresAt: next.expiresAt.toISOString(),
      });
    await Promise.all([expire(), expire()]);
    expect(await prisma.dispatchOffer.count({ where: { bookingId, status: 'EXPIRED' } })).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: bookingId, type: 'dispatch.manual_required' },
      }),
    ).toBe(1);
    await prisma.booking.update({
      where: { id: bookingId },
      data: { scheduledStart: new Date(Date.now() + 3000000) },
    });
    await run({ kind: 'cutoff' });
    await run({ kind: 'cutoff' });
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } })).toMatchObject({
      status: 'CANCELLED',
      cancelReasonCode: 'NO_TECHNICIAN',
      version: 1,
    });
  });
  it('HC-51/HC-103 scopes priority to customer history, retries on decline, rejects the wrong role and dispatches unpaid bookings only once per version', async () => {
    await postBooking(bookingInput(), randomUUID(), technicianToken).expect(403);
    const actor = await createActor('TECHNICIAN');
    const area = 'HC51-' + randomUUID();
    await prisma.technicianProfile.create({
      data: { userId: actor.id, isOnline: true, skills: ['CLEANING'], serviceAreas: [area] },
    });
    const { id: technicianId } = await createActor('TECHNICIAN');
    await prisma.technicianProfile.create({
      data: {
        userId: technicianId,
        skills: ['CLEANING'],
        isOnline: true,
        serviceAreas: [area],
        rating: 2,
      },
    });
    await prisma.locationPing.create({
      data: {
        technicianId,
        lat: address.lat,
        lng: address.lng,
        flagged: true,
        recordedAt: new Date(),
      },
    });
    const handler = app.get(DispatchHandler);
    const history = (customerId: string) =>
      prisma.booking.create({
        data: {
          code: randomUUID(),
          customerId,
          technicianId,
          serviceId,
          status: 'COMPLETED',
          paymentStatus: 'PAID',
          scheduledStart: new Date(Date.now() - 5 * HOUR_MS),
          scheduledEnd: new Date(Date.now() - 3 * HOUR_MS),
          addressSnapshot: { ...address },
          lat: address.lat,
          lng: address.lng,
          subtotal: 180000,
          total: 195000,
        },
      });
    await history(otherId);
    const result = await postBooking({
      ...bookingInput(),
      preferredTechnicianId: technicianId,
    }).expect(201);
    const bookingId = (result.body as BookingDetail).id;
    await prisma.booking.update({
      where: { id: bookingId },
      data: { addressSnapshot: { ...address, ward: null, district: area, city: area } },
    });
    const { payload } = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: bookingId, type: 'booking.created' },
    });
    const event = bookingCreatedSchema.parse(payload);
    expect(event.preferredTechnicianId).toBeNull();
    await expect(handler.created({ ...event, technicianId })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await Promise.all([handler.created(event), handler.created(event)]);
    const offers = await prisma.dispatchOffer.findMany({ where: { bookingId } });
    expect(offers).toMatchObject([{ technicianId: actor.id, status: 'PENDING' }]);
    await prisma.dispatchOffer.updateMany({ where: { bookingId }, data: { status: 'DECLINED' } });
    await handler.created(event);
    expect(await prisma.dispatchOffer.count({ where: { bookingId } })).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: bookingId, type: 'dispatch.offer_created' },
      }),
    ).toBe(1);
    await prisma.technicianDispatchLimit.create({
      data: { technicianId: actor.id, suspended: true, version: 1 },
    });
    await prisma.technicianProfile.update({
      where: { userId: technicianId },
      data: { isOnline: false },
    });
    await prisma.booking.update({ where: { id: bookingId }, data: { version: 1 } });
    const rescheduled = {
      ...event,
      previousScheduledStart: event.scheduledStart,
      previousScheduledEnd: event.scheduledEnd,
      version: 1,
      status: 'PENDING_DISPATCH',
      redispatchRequired: true,
      previousTechnicianId: null,
      technicianId: null,
    };
    await handler.rescheduled(rescheduled);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: bookingId, type: 'dispatch.manual_required' },
      }),
    ).toBe(1);
    await history(ownerId);
    await prisma.technicianProfile.update({
      where: { userId: technicianId },
      data: { isOnline: true },
    });
    await prisma.technicianDispatchLimit.update({
      where: { technicianId: actor.id },
      data: { suspended: false, version: 2 },
    });
    await prisma.booking.update({ where: { id: bookingId }, data: { version: 2 } });
    await handler.rescheduled(rescheduled);
    expect(await prisma.dispatchOffer.count({ where: { bookingId } })).toBe(1);
    await handler.rescheduled({ ...rescheduled, version: 2 });
    expect(
      await prisma.dispatchOffer.findFirst({ where: { bookingId, status: 'PENDING' } }),
    ).toMatchObject({ technicianId: actor.id });

    for (const kind of ['decline', 'expire'] as const) {
      const repeat = await postBooking({
        ...bookingInput(),
        preferredTechnicianId: technicianId,
      }).expect(201);
      const repeatId = (repeat.body as BookingDetail).id;
      await prisma.booking.update({
        where: { id: repeatId },
        data: { addressSnapshot: { ...address, ward: null, district: area, city: area } },
      });
      const created = await prisma.outboxEvent.findFirstOrThrow({
        where: { aggregateId: repeatId, type: 'booking.created' },
      });
      expect(bookingCreatedSchema.parse(created.payload).preferredTechnicianId).toBe(technicianId);
      await handler.created(created.payload);
      const pending = () =>
        prisma.dispatchOffer.findMany({ where: { bookingId: repeatId, status: 'PENDING' } });
      const first = await pending();
      expect(first).toMatchObject([{ technicianId }]);
      if (kind === 'expire') {
        await prisma.dispatchOffer.update({
          where: { id: first[0]!.id },
          data: { expiresAt: new Date(Date.now() - 1000) },
        });
        await handler.finish(repeatId, { kind, offerId: first[0]!.id, version: 0 });
      } else {
        await handler.finish(repeatId, {
          kind,
          technicianId,
          offerExpiresAt: first[0]!.expiresAt.toISOString(),
        });
      }
      expect(await pending()).toMatchObject([{ technicianId: actor.id }]);
    }
  });
});
