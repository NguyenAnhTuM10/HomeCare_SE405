import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { CustomerHomeOverview } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('Customer home overview API (e2e, HC-98)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let customerToken: string;
  let otherToken: string;
  let technicianToken: string;
  let adminToken: string;
  let customerId: string;
  let otherId: string;
  let serviceId: string;
  let addressId: string;
  let deviceId: string;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const createBooking = (token: string, address: string) =>
    request(http)
      .post(`${API}/bookings`)
      .set(auth(token))
      .set('Idempotency-Key', randomUUID())
      .send({
        serviceId,
        addressId: address,
        scheduledStart: new Date(Date.now() + 4 * HOUR_MS).toISOString(),
      });

  const createAddress = async (token: string, label: string) => {
    const response = await request(http)
      .post(`${API}/addresses`)
      .set(auth(token))
      .send({
        label,
        line1: '12 Nguyễn Du',
        ward: 'Bến Nghé',
        district: 'Quận 1',
        city: 'TP.HCM',
        lat: 10.78,
        lng: 106.7,
      })
      .expect(201);
    return response.body.id as string;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);

    const [customer, other, technician, admin] = await Promise.all([
      prisma.user.create({
        data: {
          email: `home-${unique()}@example.com`,
          fullName: 'Khách A',
          role: 'CUSTOMER',
          passwordHash,
        },
      }),
      prisma.user.create({
        data: {
          email: `home-${unique()}@example.com`,
          fullName: 'Khách B',
          role: 'CUSTOMER',
          passwordHash,
        },
      }),
      prisma.user.create({
        data: {
          email: `home-tech-${unique()}@homecare.test`,
          fullName: 'KTV',
          role: 'TECHNICIAN',
          passwordHash,
          technicianProfile: { create: {} },
        },
      }),
      prisma.user.create({
        data: {
          email: `home-admin-${unique()}@homecare.test`,
          fullName: 'Admin',
          role: 'ADMIN',
          passwordHash,
        },
      }),
    ]);
    customerId = customer.id;
    otherId = other.id;
    const tokens = app.get(TokenService);
    customerToken = await tokens.signAccessToken(
      { id: customer.id, role: 'CUSTOMER' },
      randomUUID(),
    );
    otherToken = await tokens.signAccessToken({ id: other.id, role: 'CUSTOMER' }, randomUUID());
    technicianToken = await tokens.signAccessToken(
      { id: technician.id, role: 'TECHNICIAN' },
      randomUUID(),
    );
    adminToken = await tokens.signAccessToken({ id: admin.id, role: 'ADMIN' }, randomUUID());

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
    await prisma.deviceType.upsert({
      where: { type: 'Máy lạnh' },
      update: {},
      create: {
        type: 'Máy lạnh',
        domain: 'CLEANING',
        cycleDays: 90,
        serviceCode: 'cleaning-aircon',
      },
    });
    const service = await prisma.service.create({
      data: {
        code: `home-service-${unique()}`,
        domain: 'CLEANING',
        title: 'Vệ sinh máy lạnh',
        subtitle: 'Dàn lạnh',
        description: 'Vệ sinh máy lạnh',
        basePrice: 180_000,
        durationMin: 60,
      },
    });
    serviceId = service.id;
    addressId = await createAddress(customerToken, 'Nhà A');
    const otherAddress = await createAddress(otherToken, 'Nhà B');

    // Thiết bị sức khỏe thấp + nhắc quá hạn của khách A.
    const device = await request(http)
      .post(`${API}/devices`)
      .set(auth(customerToken))
      .send({ name: 'Máy lạnh phòng ngủ', type: 'Máy lạnh', brand: 'Daikin', room: 'Phòng ngủ' })
      .expect(201);
    deviceId = device.body.id as string;
    await prisma.device.update({
      where: { id: deviceId },
      data: { lastServicedAt: new Date(Date.now() - 200 * DAY_MS), healthScore: 40 },
    });
    const yesterday = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
    await request(http)
      .post(`${API}/reminders`)
      .set(auth(customerToken))
      .send({ deviceId, title: 'Bảo trì máy lạnh', domain: 'CLEANING', dueDate: yesterday })
      .expect(201);

    // Lịch + giao dịch của khách A.
    const booking = await createBooking(customerToken, addressId).expect(201);
    await prisma.payment.create({
      data: {
        bookingId: booking.body.id,
        amount: 180_000,
        method: 'GATEWAY',
        provider: 'vnpay',
        status: 'SUCCEEDED',
        txnRef: `HOME-${unique()}`,
        paidAt: new Date(),
        expiresAt: new Date(Date.now() + HOUR_MS),
      },
    });

    // Dữ liệu riêng của khách B để kiểm IDOR.
    await request(http)
      .post(`${API}/devices`)
      .set(auth(otherToken))
      .send({ name: 'Tủ lạnh nhà B', type: 'Tủ lạnh', brand: 'LG', room: 'Bếp' })
      .expect(201);
    const otherBooking = await createBooking(otherToken, otherAddress).expect(201);
    await prisma.payment.create({
      data: {
        bookingId: otherBooking.body.id,
        amount: 999_000,
        method: 'GATEWAY',
        provider: 'vnpay',
        status: 'SUCCEEDED',
        txnRef: `HOME-${unique()}`,
        paidAt: new Date(),
        expiresAt: new Date(Date.now() + HOUR_MS),
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('chặn ẩn danh (401) và sai vai trò (403)', async () => {
    await request(http).get(`${API}/home/overview`).expect(401);
    const tech = await request(http)
      .get(`${API}/home/overview`)
      .set(auth(technicianToken))
      .expect(403);
    expect(tech.body.code).toBe('FORBIDDEN');
    await request(http).get(`${API}/home/overview`).set(auth(adminToken)).expect(403);
  });

  it('trả tổng quan của chính khách và không lộ dữ liệu khách khác (IDOR)', async () => {
    const response = await request(http)
      .get(`${API}/home/overview`)
      .set(auth(customerToken))
      .expect(200);
    const overview = response.body as CustomerHomeOverview;
    expect(overview.stats).toMatchObject({
      devices: 1,
      devicesNeedingAttention: 1,
      upcomingBookings: 1,
      recentPayments: 1,
    });
    expect(overview.stats.alerts).toBeGreaterThanOrEqual(1);
    expect(overview.devices).toHaveLength(1);
    expect(overview.devices[0]?.id).toBe(deviceId);
    expect(overview.alerts.some((a) => a.kind === 'reminder' && a.level === 'high')).toBe(true);
    // Đợt 1, B5: một máy chỉ một cảnh báo, cùng mức thì giữ nhắc việc và ghi số ngày của máy.
    const ofDevice = overview.alerts.filter((a) => a.deviceId === deviceId);
    expect(ofDevice).toHaveLength(1);
    expect(ofDevice[0]?.description).toMatch(/200 ngày chưa bảo trì · nên \d+ ngày một lần/);
    expect(overview.upcomingBookings).toHaveLength(1);
    expect(overview.upcomingBookings[0]?.serviceTitle).toBe('Vệ sinh máy lạnh');
    expect(overview.recentPayments[0]?.amount).toBe(180_000);
    expect(overview.recentPayments[0]?.serviceTitle).toBe('Vệ sinh máy lạnh');

    const other = await request(http).get(`${API}/home/overview`).set(auth(otherToken)).expect(200);
    const otherOverview = other.body as CustomerHomeOverview;
    expect(otherOverview.stats.devices).toBe(1);
    expect(otherOverview.devices[0]?.name).toBe('Tủ lạnh nhà B');
    expect(otherOverview.stats.upcomingBookings).toBe(1);
    expect(otherOverview.stats.recentPayments).toBe(1);
    expect(otherOverview.recentPayments[0]?.amount).toBe(999_000);
    expect(otherOverview.alerts).toEqual([]);
    expect(otherOverview.stats.upcomingBookings).not.toBe(2);
    expect(otherId).not.toBe(customerId);
  });

  it('cập nhật số liệu ngay sau khi đặt lịch mới', async () => {
    const before = await request(http)
      .get(`${API}/home/overview`)
      .set(auth(customerToken))
      .expect(200);
    expect((before.body as CustomerHomeOverview).stats.upcomingBookings).toBe(1);
    await createBooking(customerToken, addressId).expect(201);
    const after = await request(http)
      .get(`${API}/home/overview`)
      .set(auth(customerToken))
      .expect(200);
    const overview = after.body as CustomerHomeOverview;
    expect(overview.stats.upcomingBookings).toBe(2);
    expect(overview.upcomingBookings).toHaveLength(2);
    expect(overview.trackedBooking).toBeNull();

    // Thợ đang tới không còn nằm trong nhóm "sắp tới" nhưng vẫn phải hiện ở thẻ theo dõi.
    const moving = overview.upcomingBookings[0]!;
    await prisma.booking.update({ where: { id: moving.id }, data: { status: 'EN_ROUTE' } });
    const tracked = await request(http)
      .get(`${API}/home/overview`)
      .set(auth(customerToken))
      .expect(200);
    expect((tracked.body as CustomerHomeOverview).trackedBooking).toMatchObject({
      id: moving.id,
      status: 'EN_ROUTE',
    });
  });
});
