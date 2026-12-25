import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse, DeviceView, NotificationPage } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { REDIS } from '../src/infra/redis/redis.module';
import { ProactiveSuggestionService, WeatherService } from '../src/modules/recommendation';
import { vietnamDay } from '../src/modules/recommendation/domain/suggestion.message';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const DAY_MS = 24 * 60 * 60 * 1000;
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('Proactive suggestion push (e2e, HC-48)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let weatherStub: { getCurrent: jest.Mock };
  let suggestions: ProactiveSuggestionService;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const registerCustomer = async () => {
    const email = `suggestion-${unique()}@example.com`;
    const response = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName: 'Khách Gợi Ý Chủ Động', email, password: PASSWORD })
      .expect(201);
    const body = response.body as AuthResponse;
    return { id: body.user.id, token: body.accessToken };
  };

  const giveDueDeviceWithAddress = async (token: string) => {
    await request(http)
      .post(`${API}/addresses`)
      .set(auth(token))
      .send({
        label: 'Nhà',
        line1: '12 Nguyễn Văn Linh',
        ward: 'Tân Phú',
        district: 'Quận 7',
        city: 'TP.HCM',
        lat: 10.734,
        lng: 106.721,
      })
      .expect(201);
    const device = await request(http)
      .post(`${API}/devices`)
      .set(auth(token))
      .send({ name: 'Máy lạnh phòng ngủ', type: 'Máy lạnh', brand: 'Daikin', room: 'Phòng ngủ' })
      .expect(201);
    await prisma.device.update({
      where: { id: (device.body as DeviceView).id },
      data: { lastServicedAt: new Date(Date.now() - 200 * DAY_MS) },
    });
  };

  beforeAll(async () => {
    weatherStub = {
      getCurrent: jest.fn().mockResolvedValue({
        temperatureC: 35,
        precipitationMm: 0,
        weatherCode: 1,
        description: 'Nắng',
      }),
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(WeatherService)
      .useValue(weatherStub)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    suggestions = app.get(ProactiveSuggestionService);

    await prisma.deviceType.upsert({
      where: { type: 'Máy lạnh' },
      update: { domain: 'CLEANING', cycleDays: 90, serviceCode: 'cleaning-aircon' },
      create: {
        type: 'Máy lạnh',
        domain: 'CLEANING',
        cycleDays: 90,
        serviceCode: 'cleaning-aircon',
      },
    });
    for (const service of [
      {
        code: 'cleaning-aircon',
        domain: 'CLEANING' as const,
        title: 'Vệ sinh máy lạnh',
        subtitle: 'Dàn lạnh, lưới lọc',
        description: 'Vệ sinh máy lạnh',
        basePrice: 180_000,
        durationMin: 60,
        demandLabel: 'Cao',
      },
    ]) {
      await prisma.service.upsert({
        where: { code: service.code },
        update: service,
        create: service,
      });
    }
    // Một KTV phục vụ Quận 7 để lý do "thợ gần" có số liệu thật.
    await prisma.user.create({
      data: {
        email: `suggestion-tech-${unique()}@homecare.test`,
        fullName: 'KTV Quận 7',
        role: 'TECHNICIAN',
        passwordHash: 'not-used',
        technicianProfile: {
          create: { serviceAreas: ['Quận 7'], skills: ['CLEANING'], isOnline: true },
        },
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('sends one push and one in-app notification per customer per day with real data', async () => {
    const customer = await registerCustomer();
    await giveDueDeviceWithAddress(customer.token);

    await expect(suggestions.suggestForUser(customer.id, '2026-12-22')).resolves.toBe(true);
    // Same day again: the dedupe key keeps a single notification (rate limit 1/day).
    await expect(suggestions.suggestForUser(customer.id, '2026-12-22')).resolves.toBe(true);

    const rows = await prisma.notification.findMany({
      where: { userId: customer.id, type: 'recommendation.suggested' },
      include: { deliveries: true },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe('Gợi ý chăm sóc nhà');
    // Temperature and nearby-technician count come from the data at send time.
    expect(rows[0]?.body).toContain('35°C');
    expect(rows[0]?.body).toContain('Quận 7');
    expect(rows[0]?.deliveries.map((delivery) => delivery.channel)).toContain('PUSH');

    // IDOR: another customer does not see this notification.
    const other = await registerCustomer();
    const otherList = await request(http)
      .get(`${API}/notifications`)
      .set(auth(other.token))
      .expect(200);
    expect((otherList.body as NotificationPage).items).toHaveLength(0);
  });

  it('respects the notification preference: in-app only when maintenance alerts are off', async () => {
    const customer = await registerCustomer();
    await giveDueDeviceWithAddress(customer.token);
    await request(http)
      .put(`${API}/notifications/preferences`)
      .set(auth(customer.token))
      .send({ visitReminder: true, quote: true, maintenanceDue: false })
      .expect(200);

    await expect(suggestions.suggestForUser(customer.id, '2026-12-22')).resolves.toBe(true);
    const row = await prisma.notification.findFirstOrThrow({
      where: { userId: customer.id, type: 'recommendation.suggested' },
      include: { deliveries: true },
    });
    expect(row.deliveries.map((delivery) => delivery.channel)).toEqual(['REALTIME']);
  });

  it('does not push to a new customer with no real trigger (no POPULAR spam)', async () => {
    const customer = await registerCustomer();
    await expect(suggestions.suggestForUser(customer.id, '2026-12-22')).resolves.toBe(false);
    const rows = await prisma.notification.count({
      where: { userId: customer.id, type: 'recommendation.suggested' },
    });
    expect(rows).toBe(0);
  });

  it('runs one daily tick across candidates and holds the Redis day lock', async () => {
    const redis = app.get<import('ioredis').default>(REDIS);
    // Cố định 10:00 giờ Việt Nam để test luôn chạy trong khung gửi.
    const now = new Date(`${vietnamDay(new Date())}T10:00:00+07:00`);
    // Clear only this run's lock (QUEUE_PREFIX is unique per test process).
    const prefix = process.env.QUEUE_PREFIX ?? 'homecare';
    const dayKey = `${prefix}:recommendation:push:day:${new Date(now.getTime() + 7 * 3600_000)
      .toISOString()
      .slice(0, 10)}`;
    await redis.del(dayKey);

    await expect(suggestions.tick(now)).resolves.toBeGreaterThanOrEqual(1);
    // Second call the same day is locked out.
    await expect(suggestions.tick(now)).resolves.toBe(0);
  });
});
