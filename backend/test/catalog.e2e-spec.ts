/**
 * Kiểm thử e2e catalog (HC-17, PR #37): gọi HTTP thật tới 4 route, kiểm tra bắt buộc đăng nhập, lọc dịch vụ ngừng bán,
 * lọc voucher hết hạn/hết lượt, và response không lộ trường nội bộ. Dữ liệu test gắn `tag` ngẫu nhiên để không đụng seed.
 */
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type {
  AuthResponse,
  BookingOptionsResponse,
  RepairOptionsResponse,
  ServiceView,
} from '@homecare/shared';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';

const API = '/api/v1';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const DAY = 86_400_000;

describe('Catalog (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let token: string;
  const tag = unique();
  let cleaningId: string;
  let inactiveId: string;
  let inspectionId: string;

  const get = (path: string) =>
    request(http).get(`${API}${path}`).set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    const res = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({
        fullName: 'Khách Catalog',
        email: `catalog-${tag}@example.com`,
        password: 'Secret123',
      })
      .expect(201);
    token = (res.body as AuthResponse).accessToken;

    const base = { description: 'Mô tả', basePrice: 180_000, durationMin: 60 };
    cleaningId = (
      await prisma.service.create({
        data: {
          ...base,
          code: `c-${tag}`,
          domain: 'CLEANING',
          title: 'Vệ sinh test',
          sortOrder: -2,
        },
      })
    ).id;
    await prisma.service.create({
      data: { ...base, code: `r-${tag}`, domain: 'REPAIR', title: 'Sửa test', sortOrder: -1 },
    });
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
    const window = { startsAt: new Date(now - DAY), endsAt: new Date(now + DAY) };
    const voucher = { discountType: 'FIXED' as const, value: 30_000, minOrder: 150_000 };
    await prisma.voucher.createMany({
      data: [
        { ...voucher, ...window, code: `OK-${tag}`, usageLimit: 10, usedCount: 3 },
        { ...voucher, ...window, code: `FULL-${tag}`, usageLimit: 5, usedCount: 5 },
        {
          ...voucher,
          code: `OLD-${tag}`,
          startsAt: new Date(now - 3 * DAY),
          endsAt: new Date(now - DAY),
        },
        {
          ...voucher,
          code: `NEW-${tag}`,
          startsAt: new Date(now + DAY),
          endsAt: new Date(now + 3 * DAY),
        },
      ],
    });
    await prisma.addOn.create({ data: { code: `a-${tag}`, label: 'Add-on test', price: 20_000 } });
    await prisma.addOn.create({
      data: { code: `ai-${tag}`, label: 'Add-on tắt', price: 1, isActive: false },
    });

    const settings = {
      PLATFORM_FEE: 15_000,
      REPAIR_DIAGNOSTIC_FEE: 45_000,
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
    await prisma.repairUrgency.createMany({
      data: [
        { code: `n-${tag}`, label: 'Tiêu chuẩn', fee: 0, etaLabel: 'Trong ngày', sortOrder: 1 },
        { code: `p-${tag}`, label: 'Ưu tiên', fee: 65_000, etaLabel: '2 giờ', sortOrder: 2 },
        { code: `e-${tag}`, label: 'Khẩn cấp', fee: 140_000, etaLabel: '60 phút', sortOrder: 3 },
      ],
    });
    await prisma.repairRoom.create({ data: { label: `Bếp-${tag}`, sortOrder: 1 } });
  });

  afterAll(async () => {
    await app.close();
  });

  // Ca bị từ chối: không có token thì cả 4 route phải 401 (deny by default, không route nào public).
  describe('authentication', () => {
    it.each([
      '/services',
      `/services/${'0190a000-0000-7000-8000-000000000001'}`,
      '/booking-options',
      '/repair-options',
    ])('rejects anonymous GET %s with 401', async (path) => {
      const res = await request(http).get(`${API}${path}`).expect(401);
      expect(res.body).toMatchObject({ statusCode: 401, code: 'UNAUTHENTICATED' });
    });
  });

  describe('GET /services', () => {
    it('lists active services ordered by sortOrder and hides inactive ones', async () => {
      const res = await get('/services').expect(200);
      const items = res.body as ServiceView[];
      const mine = items.filter((s) => s.code.endsWith(tag));
      expect(mine.map((s) => s.code)).toEqual([`c-${tag}`, `r-${tag}`]);
      expect(mine[0]).toEqual({
        id: cleaningId,
        code: `c-${tag}`,
        domain: 'CLEANING',
        title: 'Vệ sinh test',
        subtitle: '',
        description: 'Mô tả',
        includedAreas: [],
        basePrice: 180_000,
        durationMin: 60,
        responseLabel: null,
        demandLabel: null,
      });
    });

    it('filters by domain', async () => {
      const res = await get('/services?domain=REPAIR').expect(200);
      const items = res.body as ServiceView[];
      expect(items.every((s) => s.domain === 'REPAIR')).toBe(true);
      expect(items.some((s) => s.code === `r-${tag}`)).toBe(true);
      expect(items.some((s) => s.code === `c-${tag}`)).toBe(false);
    });

    // Zod .strict(): giá trị domain sai hoặc tham số lạ đều bị chặn ở biên, không xuống DB.
    it('rejects an unknown domain and unknown query params with 400 VALIDATION_FAILED', async () => {
      const bad = await get('/services?domain=XYZ').expect(400);
      expect(bad.body.code).toBe('VALIDATION_FAILED');
      const strict = await get('/services?foo=1').expect(400);
      expect(strict.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('GET /services/:id', () => {
    it('returns the service', async () => {
      const res = await get(`/services/${cleaningId}`).expect(200);
      expect(res.body).toMatchObject({ id: cleaningId, code: `c-${tag}`, basePrice: 180_000 });
    });

    // Dịch vụ ngừng bán trả cùng 404 với id không tồn tại, để không lộ việc nó từng có.
    it('404 CATALOG_SERVICE_NOT_FOUND for unknown or inactive services', async () => {
      for (const id of ['0190a000-0000-7000-8000-0000000000ff', inactiveId]) {
        const res = await get(`/services/${id}`).expect(404);
        expect(res.body).toMatchObject({ statusCode: 404, code: 'CATALOG_SERVICE_NOT_FOUND' });
      }
    });

    it('400 for an id that is not a UUID', async () => {
      await get('/services/not-a-uuid').expect(400);
    });
  });

  describe('GET /booking-options', () => {
    // FULL = hết lượt, OLD = đã hết hạn, NEW = chưa bắt đầu: cả ba phải bị ẩn; mã OK hiện và không lộ usedCount/usageLimit.
    it('returns the platform fee, active add-ons and only redeemable vouchers', async () => {
      const res = await get('/booking-options').expect(200);
      const body = res.body as BookingOptionsResponse;
      expect(body.platformFee).toBe(15_000);
      expect(body.addOns.map((a) => a.code)).toContain(`a-${tag}`);
      expect(body.addOns.map((a) => a.code)).not.toContain(`ai-${tag}`);

      const codes = body.vouchers.map((v) => v.code);
      expect(codes).toContain(`OK-${tag}`);
      for (const hidden of ['FULL', 'OLD', 'NEW']) expect(codes).not.toContain(`${hidden}-${tag}`);

      const voucher = body.vouchers.find((v) => v.code === `OK-${tag}`);
      expect(voucher).toEqual({
        code: `OK-${tag}`,
        discountType: 'FIXED',
        value: 30_000,
        maxDiscount: null,
        minOrder: 150_000,
        endsAt: expect.any(String),
      });
      expect(JSON.stringify(res.body)).not.toMatch(/usedCount|usageLimit/);
    });
  });

  describe('GET /repair-options', () => {
    // Mức khẩn cấp phải đúng thứ tự sortOrder (0 -> 65.000 -> 140.000đ); bảo hành là bp nguyên (800 = 8%).
    it('returns fees, warranty config, urgency levels and rooms', async () => {
      const res = await get('/repair-options').expect(200);
      const body = res.body as RepairOptionsResponse;
      expect(body).toMatchObject({ diagnosticFee: 45_000, warrantyRateBp: 800, warrantyDays: 14 });
      const mine = body.urgencyLevels.filter((u) => u.code.endsWith(tag));
      expect(mine.map((u) => u.fee)).toEqual([0, 65_000, 140_000]);
      expect(mine[2]).toMatchObject({ label: 'Khẩn cấp', etaLabel: '60 phút' });
      expect(body.rooms).toContain(`Bếp-${tag}`);
    });
  });

  // Spec resale §6.1: không cho khám phá dịch vụ nội bộ qua danh sách hoặc ID.
  it('hides active inspection services from list, domain filter and detail', async () => {
    const res = await get('/services').expect(200);
    expect((res.body as ServiceView[]).some((service) => service.domain === 'INSPECTION')).toBe(
      false,
    );
    const filtered = await get('/services?domain=INSPECTION').expect(200);
    expect(filtered.body).toEqual([]);
    const detail = await get(`/services/${inspectionId}`).expect(404);
    expect(detail.body).toMatchObject({ code: 'CATALOG_SERVICE_NOT_FOUND' });
  });
});
