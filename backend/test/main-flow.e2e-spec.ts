/**
 * HC-76 — E2E luồng chính (một khách, một thợ, một lịch):
 * đặt lịch → điều phối/gán thợ → theo dõi → hoàn tất → thanh toán (giữ thu nhập) → khách xác nhận → giải ngân.
 *
 * Dùng HTTP thật (AppModule) + Postgres/Redis + outbox event thật; worker test chỉ nối
 * DispatchHandler và PaymentsWorkerModule để chạy listener khi một event đã commit được phát.
 * Luồng tiền theo ADR-0009: khách trả khi việc xong; thu nhập KTV vào sổ ở trạng thái PENDING
 * (giữ) rồi chuyển AVAILABLE khi khách xác nhận hài lòng (hoặc hết 24 giờ).
 * HC-118: kiểm tra thêm luồng bảo hành miễn phí từ ca gốc đã hoàn tất.
 * HC-118: kiểm tra cờ ca làm lại trong offer, danh sách và chi tiết của KTV.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  bookingDetailSchema,
  signVnpParams,
  type BookingDetail,
  type CreatePaymentResponse,
  type EarningEntry,
  type TechnicianJobActionResponse,
  type TechnicianJobReportResponse,
  type UserRole,
} from '@homecare/shared';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { CoreModule } from '../src/common/core.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { WorkerHost } from '../src/infra/queue';
import { BookingModule, BookingWarrantyService } from '../src/modules/booking';
import { DispatchHandler } from '../src/modules/dispatch';
import { TokenService } from '../src/modules/identity';
import { PaymentsWorkerModule } from '../src/modules/payments';

const API = '/api/v1';
const HOUR_MS = 60 * 60_000;
const SERVICE_PRICE = 200_000;
const PLATFORM_FEE = 15_000;
const TOTAL = SERVICE_PRICE + PLATFORM_FEE;
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const payDateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

describe('Main flow E2E (HC-76): booking → dispatch → tracking → payment → payout', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let config: AppConfig;
  let worker: TestingModule;
  let transactionNo = 760_000;

  let customer: { id: string; token: string };
  let technician: { id: string; token: string };
  let serviceId: string;
  let addressId: string;
  // HC-118: tách vùng điều phối của dữ liệu test để chạy lại trên DB giữ nguyên dữ liệu.
  const district = `HC76-${randomUUID()}`;
  const city = 'HC76';

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const seedActor = async (role: UserRole, extra: Record<string, unknown> = {}) => {
    const email = `hc76-${role.toLowerCase()}-${unique()}@example.com`;
    const { id } = await prisma.user.create({
      data: {
        email,
        fullName: `Người dùng HC-76 (${role})`,
        passwordHash: 'not-used',
        role,
        ...extra,
      },
    });
    const token = await app.get(TokenService).signAccessToken({ id, role }, randomUUID());
    return { id, email, token };
  };

  /**
   * Phát một event OUTBOX ĐÃ COMMIT qua đúng EventEmitter2 mà worker dùng (thay cho OutboxRelay.tick
   * để test không phải chờ poll). Chỉ truyền đúng type + payload như relay làm.
   */
  const deliverOutbox = async (aggregateId: string, type: string) => {
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId, type },
      orderBy: { createdAt: 'desc' },
    });
    await worker.get(EventEmitter2).emitAsync(event.type, event.payload);
    return event;
  };

  const submitReport = async (
    bookingId: string,
    status: TechnicianJobReportResponse['status'],
    token = technician.token,
  ) => {
    const png = await sharp({
      create: { width: 2, height: 2, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    const issue = (phase: 'before' | 'after') =>
      request(http)
        .post(`${API}/technician/jobs/${bookingId}/report/photos`)
        .set(auth(token))
        .send({ phase })
        .expect(201);
    const before = (await issue('before')).body as { objectKey: string; uploadUrl: string };
    const after = (await issue('after')).body as { objectKey: string; uploadUrl: string };
    for (const photo of [before, after]) {
      await request(http)
        .put(`${API}${photo.uploadUrl}`)
        .set(auth(token))
        .attach('photo', png, { filename: 'test.png', contentType: 'image/png' })
        .expect(204);
    }
    const report = await request(http)
      .post(`${API}/technician/jobs/${bookingId}/report`)
      .set(auth(token))
      .send({
        checkedItems: ['scope', 'result', 'cleanup'],
        beforePhotoKey: before.objectKey,
        afterPhotoKey: after.objectKey,
        note: 'Đã vệ sinh xong.',
      })
      .expect(201);
    expect(report.body as TechnicianJobReportResponse).toMatchObject({ status });
  };

  const callbackFor = (paymentUrl: string) => {
    const checkout = new URL(paymentUrl).searchParams;
    const params = {
      vnp_TmnCode: checkout.get('vnp_TmnCode')!,
      vnp_TxnRef: checkout.get('vnp_TxnRef')!,
      vnp_Amount: checkout.get('vnp_Amount')!,
      vnp_OrderInfo: checkout.get('vnp_OrderInfo')!,
      vnp_PayDate: payDateFormat.format(new Date()).replace(/\D/g, ''),
      vnp_TransactionNo: String(++transactionNo),
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_BankCode: 'NCB',
      vnp_CardType: 'ATM',
    };
    return { ...params, vnp_SecureHash: signVnpParams(params, config.get('VNPAY_HASH_SECRET')) };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    config = app.get(AppConfig);

    // Worker-lite: chỉ DispatchHandler + PaymentsWorkerModule, không bật BullMQ worker thật.
    // BookingModule cấp BookingTransitionService cho DispatchHandler (HC-60), nối giống WorkerModule.
    worker = await Test.createTestingModule({
      imports: [CoreModule, BookingModule, PaymentsWorkerModule],
      providers: [DispatchHandler],
    })
      .overrideProvider(WorkerHost)
      .useValue({})
      .compile();
    await worker.init();

    customer = await seedActor('CUSTOMER');
    technician = await seedActor('TECHNICIAN', {
      technicianProfile: {
        create: {
          isOnline: true,
          skills: ['CLEANING'],
          serviceAreas: [district],
          rating: 4.8,
          experienceYears: 3,
        },
      },
    });

    const address = await prisma.address.create({
      data: {
        userId: customer.id,
        label: 'Nhà',
        line1: '12 Nguyễn Du',
        district,
        city,
        lat: 10.7769,
        lng: 106.7009,
      },
    });
    addressId = address.id;

    const service = await prisma.service.create({
      data: {
        code: `hc76-${unique()}`,
        domain: 'CLEANING',
        title: 'Vệ sinh nhà HC-76',
        description: 'Dịch vụ luồng chính',
        basePrice: SERVICE_PRICE,
        durationMin: 60,
      },
    });
    serviceId = service.id;

    const pricingSettings = {
      PLATFORM_FEE,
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
    await worker?.close();
    await app?.close();
  });

  it('runs one booking from creation to technician payout', async () => {
    // 1) Khách đặt lịch: chờ điều phối, chưa thanh toán (ADR-0009), có Idempotency-Key.
    const scheduledStart = new Date(Date.now() + 2.5 * HOUR_MS).toISOString();
    const created = await request(http)
      .post(`${API}/bookings`)
      .set(auth(customer.token))
      .set('Idempotency-Key', randomUUID())
      .send({ serviceId, addressId, scheduledStart })
      .expect(201);
    const booking = created.body as BookingDetail;
    expect(booking).toMatchObject({
      status: 'PENDING_DISPATCH',
      paymentStatus: 'UNPAID',
      total: TOTAL,
    });

    // 2) Worker phát booking.created → DispatchHandler tạo offer cho KTV đủ điều kiện.
    await deliverOutbox(booking.id, 'booking.created');
    const offer = await prisma.dispatchOffer.findFirstOrThrow({ where: { bookingId: booking.id } });
    expect(offer).toMatchObject({ technicianId: technician.id, status: 'PENDING' });
    expect(offer.expiresAt.getTime()).toBeGreaterThan(Date.now());

    // 3) KTV nhận offer → ASSIGNED; xuất phát → EN_ROUTE.
    const accept = await request(http)
      .put(`${API}/technician/jobs/${booking.id}/status`)
      .set(auth(technician.token))
      .send({ to: 'ASSIGNED' })
      .expect(200);
    expect((accept.body as TechnicianJobActionResponse).status).toBe('ASSIGNED');
    expect(await prisma.dispatchOffer.findUniqueOrThrow({ where: { id: offer.id } })).toMatchObject(
      { status: 'ACCEPTED' },
    );

    await request(http)
      .put(`${API}/technician/jobs/${booking.id}/status`)
      .set(auth(technician.token))
      .send({ to: 'EN_ROUTE' })
      .expect(200)
      .then((response) =>
        expect(response.body as TechnicianJobActionResponse).toMatchObject({ status: 'EN_ROUTE' }),
      );

    // 4) Theo dõi: KTV gửi GPS khi EN_ROUTE; điểm được lưu thật (và là GPS yếu → cho báo đến tay).
    const locationAt = new Date(Date.now() - 500).toISOString();
    await request(http)
      .post(`${API}/technician/jobs/${booking.id}/location`)
      .set(auth(technician.token))
      .send({ lat: 10.7769, lng: 106.7009, accuracy: 150, recordedAt: locationAt })
      .expect(201);
    expect(
      await prisma.locationPing.findFirstOrThrow({
        where: { bookingId: booking.id, technicianId: technician.id },
      }),
    ).toMatchObject({ accuracy: 150, flagged: false });

    // Khách xem lịch theo dõi: lấy chi tiết booking thấy KTV được gán và trạng thái EN_ROUTE.
    await request(http)
      .get(`${API}/bookings/${booking.id}`)
      .set(auth(customer.token))
      .expect(200)
      .then((response) => {
        expect(response.body).toMatchObject({
          status: 'EN_ROUTE',
          technician: { id: technician.id, name: expect.any(String) },
        });
      });

    // 5) Đến nơi (báo thủ công vì GPS yếu) → bắt đầu làm → gửi ảnh trước/sau → WORK_DONE.
    await request(http)
      .put(`${API}/technician/jobs/${booking.id}/status`)
      .set(auth(technician.token))
      .send({ to: 'ARRIVED' })
      .expect(200)
      .then((response) =>
        expect(response.body as TechnicianJobActionResponse).toMatchObject({ status: 'ARRIVED' }),
      );
    await request(http)
      .put(`${API}/technician/jobs/${booking.id}/status`)
      .set(auth(technician.token))
      .send({ to: 'IN_PROGRESS' })
      .expect(200)
      .then((response) =>
        expect(response.body as TechnicianJobActionResponse).toMatchObject({
          status: 'IN_PROGRESS',
        }),
      );

    await submitReport(booking.id, 'WORK_DONE');

    // 6) Khách thanh toán sau khi xong (ADR-0009): tạo payment → IPN hợp lệ → booking COMPLETED + PAID.
    const paymentRes = await request(http)
      .post(`${API}/payments`)
      .set(auth(customer.token))
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId: booking.id, returnTo: 'MOBILE' })
      .expect(201);
    const payment = paymentRes.body as CreatePaymentResponse;
    expect(payment).toMatchObject({ status: 'PENDING', amount: TOTAL });

    const ipn = await request(http)
      .get(`${API}/payments/vnpay/ipn`)
      .query(new URLSearchParams(callbackFor(payment.paymentUrl)).toString())
      .expect(200);
    expect(ipn.body).toMatchObject({ RspCode: '00' });

    // 7) Worker ghi thu nhập KTV từ payment.succeeded: trạng thái PENDING = tiền đang được giữ.
    await deliverOutbox(payment.paymentId, 'payment.succeeded');
    const entry = await prisma.technicianLedgerEntry.findUniqueOrThrow({
      where: { sourceKey: `payment.succeeded:${payment.paymentId}` },
    });
    expect(entry).toMatchObject({
      bookingId: booking.id,
      technicianId: technician.id,
      paymentId: payment.paymentId,
      status: 'PENDING',
      releasedAt: null,
    });
    expect(entry.amount).toBeGreaterThan(0);
    expect(entry.availableAt.getTime()).toBeGreaterThan(Date.now() + 23 * HOUR_MS);

    // 8) Khách xác nhận hài lòng → thu nhập chuyển AVAILABLE (giải ngân), audit + outbox cùng transaction.
    const confirm = await request(http)
      .post(`${API}/payments/earnings/confirm-satisfaction`)
      .set(auth(customer.token))
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId: booking.id })
      .expect(200);
    expect(confirm.body as EarningEntry).toMatchObject({
      id: entry.id,
      bookingId: booking.id,
      status: 'AVAILABLE',
      amount: entry.amount,
    });
    expect((confirm.body as EarningEntry).releasedAt).not.toBeNull();

    expect(
      await prisma.technicianLedgerEntry.findUniqueOrThrow({ where: { id: entry.id } }),
    ).toMatchObject({ status: 'AVAILABLE' });
    expect(
      await prisma.outboxEvent.findFirst({
        where: { aggregateId: entry.id, type: 'ledger.earning_released' },
      }),
    ).not.toBeNull();
    expect(
      await prisma.auditLog.findFirst({
        where: { entityId: entry.id, action: 'ledger.earning_released', actorId: customer.id },
      }),
    ).not.toBeNull();

    // 9) KTV thấy tiền đã khả dụng trong sổ thu nhập của mình.
    const earnings = await request(http)
      .get(`${API}/payments/earnings/me`)
      .set(auth(technician.token))
      .expect(200);
    expect(earnings.body.totals.available).toBeGreaterThanOrEqual(entry.amount);
    expect(earnings.body.entries).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: entry.id, status: 'AVAILABLE' })]),
    );

    // Toàn bộ timeline của lịch đúng thứ tự và lịch kết thúc COMPLETED + PAID.
    const history = await prisma.bookingStatusHistory.findMany({
      where: { bookingId: booking.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(history.map((row) => row.to)).toEqual([
      'PENDING_DISPATCH',
      'ASSIGNED',
      'EN_ROUTE',
      'ARRIVED',
      'IN_PROGRESS',
      'WORK_DONE',
      'COMPLETED',
    ]);
    expect(history.find((row) => row.to === 'ARRIVED')?.metadata).toMatchObject({
      manualArrival: true,
    });
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
      status: 'COMPLETED',
      paymentStatus: 'PAID',
      technicianId: technician.id,
    });
    expect(
      await prisma.jobReport.count({
        where: { bookingId: booking.id, technicianId: technician.id },
      }),
    ).toBe(1);
  });

  // HC-118, mục 5.8: kiểm tra ca miễn phí qua dispatch, báo cáo KTV và outbox đã commit.
  it('creates one repair redo per dispute and allows a review after free completion', async () => {
    const repair = await prisma.service.create({
      data: {
        code: `hc118-${unique()}`,
        domain: 'REPAIR',
        title: 'Sửa chữa bảo hành HC-118',
        description: 'Ca làm lại miễn phí',
        basePrice: SERVICE_PRICE,
        durationMin: 60,
      },
    });
    const redoTechnician = await seedActor('TECHNICIAN', {
      technicianProfile: {
        create: { isOnline: true, skills: ['REPAIR'], serviceAreas: [district] },
      },
    });
    const parentStart = new Date(Date.now() - 2 * HOUR_MS);
    const parent = await prisma.booking.create({
      data: {
        code: `hc118-parent-${unique()}`,
        customerId: customer.id,
        technicianId: redoTechnician.id,
        serviceId: repair.id,
        addressSnapshot: {
          line1: '12 Nguyễn Du',
          district,
          city,
        },
        lat: 10.7769,
        lng: 106.7009,
        scheduledStart: parentStart,
        scheduledEnd: new Date(parentStart.getTime() + HOUR_MS),
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        subtotal: SERVICE_PRICE,
        total: TOTAL,
      },
    });
    const disputeId = randomUUID();
    const warranty = app.get(BookingWarrantyService);
    const createRedo = () =>
      prisma.$transaction((tx) =>
        warranty.createRedo({ disputeId, parentBookingId: parent.id }, tx),
      );
    const earliestStart = () =>
      Math.ceil((Date.now() + 2 * HOUR_MS) / (HOUR_MS / 2)) * (HOUR_MS / 2);

    // Hai giao dịch đồng thời và một lần phát lại đều trả về cùng ca và một sự kiện tạo.
    const startBefore = earliestStart();
    const [redo, concurrent] = await Promise.all([createRedo(), createRedo()]);
    expect([startBefore, earliestStart()]).toContain(redo.scheduledStart.getTime());
    expect(concurrent.id).toBe(redo.id);
    expect((await createRedo()).id).toBe(redo.id);
    expect(await prisma.booking.count({ where: { sourceDisputeId: disputeId } })).toBe(1);
    expect(redo).toMatchObject({
      status: 'PENDING_DISPATCH',
      paymentStatus: 'UNPAID',
      parentBookingId: parent.id,
      sourceDisputeId: disputeId,
      preferredTechnicianId: redoTechnician.id,
      customerId: customer.id,
      serviceId: repair.id,
      addressSnapshot: parent.addressSnapshot,
      lat: parent.lat,
      lng: parent.lng,
      deviceId: parent.deviceId,
      subtotal: 0,
      addOnTotal: 0,
      discount: 0,
      platformFee: 0,
      total: 0,
      voucherCode: null,
    });
    expect(redo.scheduledEnd.getTime() - redo.scheduledStart.getTime()).toBe(HOUR_MS);
    expect(await prisma.bookingAddOn.count({ where: { bookingId: redo.id } })).toBe(0);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: redo.id, type: 'booking.created' },
      }),
    ).toBe(1);
    await deliverOutbox(redo.id, 'booking.created');

    const jobPath = `${API}/technician/jobs`;
    const redoAuth = auth(redoTechnician.token);
    const jobDetail = () => request(http).get(`${jobPath}/${redo.id}`).set(redoAuth).expect(200);
    // HC-118, docs/specs/luong-nghiep-vu.md mục 5.8: KTV nhận diện được ca làm lại ngay từ offer.
    await jobDetail().expect(({ body }) =>
      expect(body).toMatchObject({ id: redo.id, status: 'OFFERED', warrantyRedo: true }),
    );

    const transition = (to: string) =>
      request(http)
        .put(`${API}/technician/jobs/${redo.id}/status`)
        .set(auth(redoTechnician.token))
        .send({ to })
        .expect(200)
        .expect(({ body }) => expect(body).toMatchObject({ status: to }));
    await transition('ASSIGNED');
    await transition('EN_ROUTE');
    await request(http)
      .post(`${API}/technician/jobs/${redo.id}/location`)
      .set(auth(redoTechnician.token))
      .send({ lat: redo.lat, lng: redo.lng, accuracy: 150, recordedAt: new Date().toISOString() })
      .expect(201);
    await transition('ARRIVED');

    // HC-118: danh sách và chi tiết vẫn đánh dấu ca làm lại trước khi KTV bắt đầu.
    const arrivedRedo = { id: redo.id, status: 'ARRIVED', warrantyRedo: true };
    await request(http)
      .get(jobPath)
      .set(redoAuth)
      .expect(200)
      .expect(({ body }) => expect(body).toContainEqual(expect.objectContaining(arrivedRedo)));
    await jobDetail().expect(({ body }) => expect(body).toMatchObject(arrivedRedo));

    // BKG-1: ca sửa chữa bảo hành từ chối báo giá nhưng vẫn cho KTV bắt đầu công việc.
    await request(http)
      .post(`${API}/bookings/${redo.id}/quotes`)
      .set(auth(redoTechnician.token))
      .set('Idempotency-Key', randomUUID())
      .send({
        note: 'Thay linh kiện',
        lines: [{ code: 'part', price: 1000 }],
        photos: [randomUUID()],
      })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('BOOKING_REDO_QUOTE_NOT_ALLOWED'));
    await transition('IN_PROGRESS');
    await submitReport(redo.id, 'COMPLETED', redoTechnician.token);
    // HC-118: màn báo cáo có thể quay về chi tiết ca đã hoàn tất ngay.
    await jobDetail().expect(({ body }) =>
      expect(body).toMatchObject({ status: 'COMPLETED', warrantyRedo: true }),
    );

    const history = await prisma.bookingStatusHistory.findMany({ where: { bookingId: redo.id } });
    expect(history).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: null,
          to: 'PENDING_DISPATCH',
          actorRole: 'SYSTEM',
          metadata: { disputeId, parentBookingId: parent.id },
        }),
        expect.objectContaining({ from: 'IN_PROGRESS', to: 'WORK_DONE', actorRole: 'TECHNICIAN' }),
        expect.objectContaining({ from: 'WORK_DONE', to: 'COMPLETED', actorRole: 'SYSTEM' }),
      ]),
    );
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: redo.id } })).toMatchObject({
      status: 'COMPLETED',
      paymentStatus: 'UNPAID',
      total: 0,
    });
    const completed = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        aggregateId: redo.id,
        type: 'booking.status_changed',
        payload: { path: ['to'], equals: 'COMPLETED' },
      },
    });
    expect(completed.payload).toMatchObject({ from: 'WORK_DONE', actorRole: 'SYSTEM' });
    await worker.get(EventEmitter2).emitAsync(completed.type, completed.payload);
    expect(
      await prisma.auditLog.count({
        where: {
          entityId: redo.id,
          action: 'booking.status_changed',
          metadata: { path: ['to'], equals: 'COMPLETED' },
        },
      }),
    ).toBe(1);
    expect(await prisma.payment.count({ where: { bookingId: redo.id } })).toBe(0);
    expect(await prisma.technicianLedgerEntry.count({ where: { bookingId: redo.id } })).toBe(0);

    const detailPath = `${API}/bookings/${redo.id}`;
    const customerAuth = auth(customer.token);
    const review = { stars: 5, comment: 'Kỹ thuật viên sửa tốt' };
    await request(http)
      .get(detailPath)
      .set(customerAuth)
      .expect(200)
      .expect(({ body }) =>
        expect(bookingDetailSchema.parse(body)).toMatchObject({
          status: 'COMPLETED',
          paymentStatus: 'UNPAID',
          warrantyRedo: true,
        }),
      );
    await request(http)
      .post(`${detailPath}/review`)
      .set(customerAuth)
      .set('Idempotency-Key', randomUUID())
      .send(review)
      .expect(201);
    await request(http)
      .get(detailPath)
      .set(customerAuth)
      .expect(200)
      .expect(({ body }) => expect(body.review).toEqual(review));
  });

  it('blocks another customer from confirming satisfaction and any wrong role from payout actions', async () => {
    const other = await seedActor('CUSTOMER');
    const completed = await prisma.booking.findFirstOrThrow({
      where: { customerId: customer.id, status: 'COMPLETED' },
    });
    const rejected = await request(http)
      .post(`${API}/payments/earnings/confirm-satisfaction`)
      .set(auth(other.token))
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId: completed.id })
      .expect(404);
    expect(rejected.body.code).toBe('NOT_FOUND');

    await request(http).get(`${API}/payments/earnings/me`).set(auth(customer.token)).expect(403);
  });
});
