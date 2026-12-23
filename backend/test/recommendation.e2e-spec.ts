import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse, DeviceView, RecommendationResponse } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { PasswordService } from '../src/modules/identity/password.service';
import { WeatherService } from '../src/modules/recommendation';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const DAY_MS = 24 * 60 * 60 * 1000;
const QUAN_7 = { lat: 10.734, lng: 106.721 };

describe('Recommendation API (e2e, HC-43)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let weatherStub: { getCurrent: jest.Mock };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const registerCustomer = async (fullName = 'Khách Gợi Ý') => {
    const email = `recommendation-${unique()}@example.com`;
    const response = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName, email, password: PASSWORD })
      .expect(201);
    const body = response.body as AuthResponse;
    return { id: body.user.id, email, token: body.accessToken };
  };

  const createTechnicianToken = async () => {
    const user = await prisma.user.create({
      data: {
        email: `recommendation-tech-${unique()}@homecare.test`,
        fullName: 'Kỹ thuật viên gợi ý',
        role: 'TECHNICIAN',
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
        technicianProfile: { create: {} },
      },
    });
    return app.get(TokenService).signAccessToken({ id: user.id, role: 'TECHNICIAN' }, randomUUID());
  };

  const createCompletedBooking = async (input: {
    customerId: string;
    serviceId: string;
    lat: number;
    lng: number;
    daysAgo?: number;
  }) => {
    const start = new Date(Date.now() - (input.daysAgo ?? 10) * DAY_MS);
    return prisma.booking.create({
      data: {
        code: `HC43-${unique()}`,
        customerId: input.customerId,
        serviceId: input.serviceId,
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 60 * 60 * 1000),
        addressSnapshot: {
          label: 'Nhà mẫu',
          line1: '12 Nguyễn Văn Linh',
          ward: 'Tân Phú',
          district: 'Quận 7',
          city: 'TP.HCM',
        },
        lat: input.lat,
        lng: input.lng,
        subtotal: 200_000,
        total: 215_000,
      },
    });
  };

  const createDevice = async (token: string, type: string, name: string, brand: string) => {
    const response = await request(http)
      .post(`${API}/devices`)
      .set(auth(token))
      .send({ name, type, brand, room: 'Bếp' })
      .expect(201);
    return response.body as DeviceView;
  };

  beforeAll(async () => {
    weatherStub = {
      getCurrent: jest.fn().mockResolvedValue({
        temperatureC: 35,
        precipitationMm: 3.2,
        weatherCode: 61,
        description: 'Mưa',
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

    for (const type of [
      {
        type: 'Máy lạnh',
        domain: 'CLEANING' as const,
        cycleDays: 90,
        serviceCode: 'cleaning-aircon',
      },
      {
        type: 'Tủ lạnh',
        domain: 'APPLIANCE' as const,
        cycleDays: 180,
        serviceCode: 'appliance-fridge',
      },
    ]) {
      await prisma.deviceType.upsert({ where: { type: type.type }, update: type, create: type });
    }
    // File e2e khác có thể đã để lại dịch vụ cùng mã trong DB dùng chung, nên ghi đè thay vì tạo mới.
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
      {
        code: 'appliance-fridge',
        domain: 'APPLIANCE' as const,
        title: 'Bảo trì tủ lạnh',
        subtitle: 'Kiểm tra block',
        description: 'Bảo trì tủ lạnh',
        basePrice: 220_000,
        durationMin: 75,
        demandLabel: 'Định kỳ',
      },
      {
        code: 'repair-water',
        domain: 'REPAIR' as const,
        title: 'Sửa chữa nước',
        subtitle: 'Rò rỉ, nghẹt lavabo',
        description: 'Sửa chữa nước',
        basePrice: 240_000,
        durationMin: 90,
        demandLabel: 'Nhanh',
      },
      {
        code: 'cleaning-deep-home',
        domain: 'CLEANING' as const,
        title: 'Tổng vệ sinh căn hộ',
        subtitle: 'Toàn bộ căn hộ',
        description: 'Tổng vệ sinh căn hộ',
        basePrice: 520_000,
        durationMin: 180,
        demandLabel: 'Cao',
      },
    ]) {
      await prisma.service.upsert({
        where: { code: service.code },
        update: service,
        create: service,
      });
    }

    // 2 KTV phục vụ Quận 7 để có yếu tố "thợ gần".
    for (let i = 0; i < 2; i += 1) {
      await prisma.user.create({
        data: {
          email: `recommendation-area-tech-${i}-${unique()}@homecare.test`,
          fullName: `KTV Quận 7 ${i}`,
          role: 'TECHNICIAN',
          passwordHash: 'not-used',
          technicianProfile: {
            create: { serviceAreas: ['Quận 7'], skills: ['CLEANING'], isOnline: true },
          },
        },
      });
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('chặn ẩn danh (401) và sai vai trò (403)', async () => {
    await request(http).get(`${API}/recommendations`).expect(401);
    const technicianToken = await createTechnicianToken();
    const forbidden = await request(http)
      .get(`${API}/recommendations`)
      .set(auth(technicianToken))
      .expect(403);
    expect(forbidden.body.code).toBe('FORBIDDEN');
  });

  it('không có vị trí vẫn gợi ý từ thiết bị và lịch sử, không gọi thời tiết', async () => {
    const customer = await registerCustomer();
    const fridge = await createDevice(customer.token, 'Tủ lạnh', 'Tủ lạnh Samsung', 'Samsung');
    await prisma.device.update({
      where: { id: fridge.id },
      data: { lastServicedAt: new Date(Date.now() - 183 * DAY_MS), healthScore: 44 },
    });

    const deepHome = await prisma.service.findUniqueOrThrow({
      where: { code: 'cleaning-deep-home' },
    });
    for (let i = 0; i < 3; i += 1) {
      await createCompletedBooking({
        customerId: customer.id,
        serviceId: deepHome.id,
        lat: 10.7769,
        lng: 106.7009,
        daysAgo: 20 + i,
      });
    }
    weatherStub.getCurrent.mockClear();

    const response = await request(http)
      .get(`${API}/recommendations`)
      .set(auth(customer.token))
      .expect(200);
    const body = response.body as RecommendationResponse;

    expect(body.location).toEqual({ used: false, district: null });
    expect(body.weather).toBeNull();
    expect(weatherStub.getCurrent).not.toHaveBeenCalled();
    expect(body.items.length).toBeGreaterThan(0);

    const fridgeItem = body.items.find((item) => item.deviceId === fridge.id);
    expect(fridgeItem?.service.code).toBe('appliance-fridge');
    expect(fridgeItem?.reasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining(['DEVICE_HEALTH_LOW', 'DEVICE_DUE']),
    );
    expect(
      body.items.find((item) => item.service.code === 'cleaning-deep-home')?.reasons[0]?.code,
    ).toBe('HISTORY_FREQUENT');
    expect(
      body.items.some((item) =>
        item.reasons.some((reason) =>
          ['WEATHER_HOT', 'WEATHER_RAIN', 'AREA_TREND', 'NEARBY_TECHNICIANS'].includes(reason.code),
        ),
      ),
    ).toBe(false);
  });

  it('có vị trí: thêm thời tiết, xu hướng khu vực và thợ gần vào lý do', async () => {
    const customer = await registerCustomer();
    const aircon = await prisma.service.findUniqueOrThrow({ where: { code: 'cleaning-aircon' } });
    const deepHome = await prisma.service.findUniqueOrThrow({
      where: { code: 'cleaning-deep-home' },
    });

    // Lịch sử của khách: tổng vệ sinh. Nhu cầu quanh Quận 7: vệ sinh máy lạnh do khách khác đặt.
    for (let i = 0; i < 3; i += 1) {
      await createCompletedBooking({
        customerId: customer.id,
        serviceId: deepHome.id,
        lat: 10.7769,
        lng: 106.7009,
        daysAgo: 30 + i,
      });
    }
    const neighbor = await registerCustomer('Hàng xóm Quận 7');
    for (let i = 0; i < 8; i += 1) {
      await createCompletedBooking({
        customerId: neighbor.id,
        serviceId: aircon.id,
        lat: QUAN_7.lat + (i % 3) * 0.002,
        lng: QUAN_7.lng + (i % 2) * 0.002,
        daysAgo: 5 + i,
      });
    }

    const response = await request(http)
      .get(`${API}/recommendations`)
      .query({ lat: QUAN_7.lat, lng: QUAN_7.lng })
      .set(auth(customer.token))
      .expect(200);
    const body = response.body as RecommendationResponse;

    expect(body.location).toEqual({ used: true, district: 'Quận 7' });
    expect(body.weather).toMatchObject({ temperatureC: 35, description: 'Mưa' });
    expect(weatherStub.getCurrent).toHaveBeenCalledWith(QUAN_7.lat, QUAN_7.lng);

    const airconItem = body.items.find((item) => item.service.code === 'cleaning-aircon');
    const codes = airconItem?.reasons.map((reason) => reason.code) ?? [];
    expect(codes).toEqual(
      expect.arrayContaining(['AREA_TREND', 'WEATHER_HOT', 'NEARBY_TECHNICIANS']),
    );
    expect(airconItem?.reasons.some((reason) => reason.text.includes('Quận 7'))).toBe(true);

    expect(
      body.items
        .find((item) => item.service.code === 'repair-water')
        ?.reasons.map((reason) => reason.code),
    ).toContain('WEATHER_RAIN');
    expect(
      body.items
        .find((item) => item.service.code === 'cleaning-deep-home')
        ?.reasons.map((reason) => reason.code),
    ).toContain('HISTORY_FREQUENT');
  });

  it('không lộ thiết bị của khách khác trong gợi ý (IDOR)', async () => {
    const owner = await registerCustomer();
    const other = await registerCustomer();
    const otherFridge = await createDevice(other.token, 'Tủ lạnh', 'Tủ lạnh nhà khác', 'LG');
    await prisma.device.update({
      where: { id: otherFridge.id },
      data: { lastServicedAt: new Date(Date.now() - 400 * DAY_MS), healthScore: 20 },
    });

    const response = await request(http)
      .get(`${API}/recommendations`)
      .set(auth(owner.token))
      .expect(200);
    const body = response.body as RecommendationResponse;
    expect(body.items.some((item) => item.deviceId === otherFridge.id)).toBe(false);
    expect(
      body.items.some((item) => item.reasons.some((reason) => reason.text.includes('nhà khác'))),
    ).toBe(false);
  });

  it('thời tiết lỗi thì vẫn trả gợi ý (degrade)', async () => {
    const customer = await registerCustomer();
    await createDevice(customer.token, 'Máy lạnh', 'Máy lạnh phòng khách', 'Daikin');
    weatherStub.getCurrent.mockResolvedValueOnce(null);

    const response = await request(http)
      .get(`${API}/recommendations`)
      .query({ lat: QUAN_7.lat, lng: QUAN_7.lng })
      .set(auth(customer.token))
      .expect(200);
    const body = response.body as RecommendationResponse;
    expect(body.weather).toBeNull();
    expect(body.items.length).toBeGreaterThan(0);
    expect(
      body.items.some((item) => item.reasons.some((reason) => reason.code === 'WEATHER_HOT')),
    ).toBe(false);
  });

  it('từ chối query sai: chỉ một toạ độ, ngoài biên, limit ngoài khoảng, trường lạ', async () => {
    const customer = await registerCustomer();
    const invalid = [
      { lat: 10.7 },
      { lng: 106.7 },
      { lat: 91, lng: 106.7 },
      { lat: 10.7, lng: 181 },
      { lat: 10.7, lng: 106.7, limit: 0 },
      { lat: 10.7, lng: 106.7, limit: 11 },
      { lat: 10.7, lng: 106.7, userId: randomUUID() },
    ];

    for (const query of invalid) {
      const response = await request(http)
        .get(`${API}/recommendations`)
        .query(query)
        .set(auth(customer.token))
        .expect(400);
      expect(response.body.code).toBe('VALIDATION_FAILED');
    }
  });
});
