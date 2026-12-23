/**
 * Kiểm thử e2e báo giá (HC-29): gọi HTTP thật tới POST /quotes. Kiểm tra: bắt buộc đăng nhập (401), schema strict chặn
 * client gửi tiền (400), tính đúng T = G + F - D cho vệ sinh có add-on + voucher, voucher hết hạn bị từ chối
 * (không bỏ qua lặng lẽ), dịch vụ đã tắt 404, sửa chữa chỉ tính phí kiểm tra.
 * Dữ liệu test gắn `tag` ngẫu nhiên, không phụ thuộc seed. Cấu hình phí được upsert (cùng cách catalog.e2e-spec).
 */
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse, QuoteResponse } from '@homecare/shared';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';

const API = '/api/v1';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const DAY = 86_400_000;

describe('Quote (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let token: string;
  const tag = unique();
  let cleaningId: string;
  let repairId: string;
  let inactiveId: string;
  let inspectionId: string;
  let addOnA: string;
  let addOnB: string;
  let urgencyId: string;

  const post = (body: object) =>
    request(http).post(`${API}/quotes`).set('Authorization', `Bearer ${token}`).send(body);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    const prisma = app.get(PrismaService);

    const res = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName: 'Khách Quote', email: `quote-${tag}@example.com`, password: 'Secret123' })
      .expect(201);
    token = (res.body as AuthResponse).accessToken;

    const base = { description: 'Mô tả', basePrice: 180_000, durationMin: 60 };
    cleaningId = (
      await prisma.service.create({
        data: { ...base, code: `c-${tag}`, domain: 'CLEANING', title: 'Vệ sinh test' },
      })
    ).id;
    // basePrice của REPAIR cố ý lớn để chứng minh nó KHÔNG vào G lúc báo giá.
    repairId = (
      await prisma.service.create({
        data: {
          ...base,
          basePrice: 999_000,
          code: `r-${tag}`,
          domain: 'REPAIR',
          title: 'Sửa test',
        },
      })
    ).id;
    inactiveId = (
      await prisma.service.create({
        data: {
          ...base,
          code: `x-${tag}`,
          domain: 'CLEANING',
          title: 'Ngừng bán',
          isActive: false,
        },
      })
    ).id;

    addOnA = (await prisma.addOn.create({ data: { code: `a-${tag}`, label: 'A', price: 20_000 } }))
      .id;
    addOnB = (await prisma.addOn.create({ data: { code: `b-${tag}`, label: 'B', price: 45_000 } }))
      .id;

    // Spec resale §6.1: tạo dịch vụ đang bán để chứng minh 404 đến từ nhóm, không phải cờ tắt.
    inspectionId = (
      await prisma.service.create({
        data: {
          ...base,
          code: `inspection-${tag}`,
          domain: 'INSPECTION',
          title: 'Kiểm định test',
          basePrice: 150_000,
          durationMin: 120,
        },
      })
    ).id;

    const now = Date.now();
    const voucher = { discountType: 'FIXED' as const, value: 30_000, minOrder: 150_000 };
    await prisma.voucher.createMany({
      data: [
        {
          ...voucher,
          code: `OK-${tag}`,
          startsAt: new Date(now - DAY),
          endsAt: new Date(now + DAY),
        },
        {
          ...voucher,
          code: `OLD-${tag}`,
          startsAt: new Date(now - 3 * DAY),
          endsAt: new Date(now - DAY),
        },
      ],
    });

    urgencyId = (
      await prisma.repairUrgency.create({
        data: { code: `e-${tag}`, label: 'Khẩn cấp', fee: 140_000, etaLabel: '60 phút' },
      })
    ).id;

    const settings = {
      PLATFORM_FEE: 15_000,
      REPAIR_DIAGNOSTIC_FEE: 100_000,
      REPAIR_WARRANTY_RATE_BP: 800,
      REPAIR_WARRANTY_DAYS: 14,
    } as const;
    for (const [key, value] of Object.entries(settings) as Array<[keyof typeof settings, number]>) {
      await prisma.catalogSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value },
      });
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects an anonymous request with 401', async () => {
    const res = await request(http)
      .post(`${API}/quotes`)
      .send({ serviceId: cleaningId })
      .expect(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'UNAUTHENTICATED' });
  });

  // Schema strict: client không thể tự đặt giá. Cả `total` lẫn `price` đều bị chặn ở biên.
  it.each([{ total: 1 }, { price: 1 }])(
    'rejects client-sent money field %j with 400 VALIDATION_FAILED',
    async (extra) => {
      const res = await post({ serviceId: cleaningId, ...extra }).expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    },
  );

  it('prices CLEANING with add-ons and a valid FIXED voucher: G 245000, F 15000, D 30000, T 230000', async () => {
    const res = await post({
      serviceId: cleaningId,
      addOnIds: [addOnA, addOnB],
      voucherCode: `OK-${tag}`,
    }).expect(200);
    const body = res.body as QuoteResponse;
    expect(body).toMatchObject({
      serviceId: cleaningId,
      domain: 'CLEANING',
      serviceAmount: 245_000,
      platformFee: 15_000,
      discount: 30_000,
      total: 230_000,
      voucherCode: `OK-${tag}`,
      note: null,
    });
    expect(body.lines.map((l) => l.kind)).toEqual([
      'SERVICE',
      'ADD_ON',
      'ADD_ON',
      'PLATFORM_FEE',
      'DISCOUNT',
    ]);
    expect(body.lines.reduce((s, l) => s + l.amount, 0)).toBe(body.total);
  });

  // Voucher hết hạn phải bị từ chối rõ ràng, không được lặng lẽ tính giá không giảm.
  it('400 VOUCHER_INVALID for an expired voucher', async () => {
    const res = await post({ serviceId: cleaningId, voucherCode: `OLD-${tag}` }).expect(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'VOUCHER_INVALID' });
  });

  it('404 CATALOG_SERVICE_NOT_FOUND for an inactive service', async () => {
    const res = await post({ serviceId: inactiveId }).expect(404);
    expect(res.body).toMatchObject({ statusCode: 404, code: 'CATALOG_SERVICE_NOT_FOUND' });
  });

  // REPAIR: G chỉ là phí kiểm tra 100000 (không basePrice 999000, không phí khẩn 140000); T = 115000.
  it('prices REPAIR as diagnostic fee + platform fee only', async () => {
    const res = await post({ serviceId: repairId, urgencyId }).expect(200);
    expect(res.body as QuoteResponse).toMatchObject({
      domain: 'REPAIR',
      serviceAmount: 100_000,
      platformFee: 15_000,
      discount: 0,
      total: 115_000,
      note: 'Giá cuối do thợ báo tại nhà, bạn duyệt trên app',
    });
  });

  it('400 QUOTE_OPTION_INVALID for REPAIR without urgencyId', async () => {
    const res = await post({ serviceId: repairId }).expect(400);
    expect(res.body.code).toBe('QUOTE_OPTION_INVALID');
  });

  // Spec resale §6.1: ID kiểm định chỉ được dùng từ luồng đồ cũ.
  it('404 CATALOG_SERVICE_NOT_FOUND for public inspection quotes and bookings', async () => {
    const quote = await post({ serviceId: inspectionId }).expect(404);
    expect(quote.body).toMatchObject({ code: 'CATALOG_SERVICE_NOT_FOUND' });
    const booking = await request(http)
      .post(`${API}/bookings`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        serviceId: inspectionId,
        addressId: cleaningId,
        scheduledStart: new Date(Date.now() + 4 * 3600_000).toISOString(),
      })
      .expect(404);
    expect(booking.body).toMatchObject({ code: 'CATALOG_SERVICE_NOT_FOUND' });
  });
});
