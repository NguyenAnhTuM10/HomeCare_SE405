import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { DemandHeatmapResponse } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const DAY_MS = 24 * 60 * 60 * 1000;
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('Admin demand heatmap API (e2e, HC-79)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let adminToken: string;
  let customerToken: string;
  let technicianToken: string;
  let serviceAId: string;
  let serviceBId: string;
  let customerId: string;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const createCompletedBooking = async (input: {
    serviceId: string;
    lat: number;
    lng: number;
    scheduledStart: Date;
    status?: 'COMPLETED' | 'CANCELLED';
  }) => {
    await prisma.booking.create({
      data: {
        code: `HC79-${unique()}`,
        customerId,
        serviceId: input.serviceId,
        status: input.status ?? 'COMPLETED',
        paymentStatus: 'PAID',
        scheduledStart: input.scheduledStart,
        scheduledEnd: new Date(input.scheduledStart.getTime() + 60 * 60 * 1000),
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

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);

    const admin = await prisma.user.create({
      data: {
        email: `heatmap-admin-${unique()}@homecare.test`,
        fullName: 'Admin Heatmap',
        role: 'ADMIN',
        passwordHash,
      },
    });
    const customer = await prisma.user.create({
      data: {
        email: `heatmap-customer-${unique()}@example.com`,
        fullName: 'Khách Heatmap',
        role: 'CUSTOMER',
        passwordHash,
      },
    });
    customerId = customer.id;
    const technician = await prisma.user.create({
      data: {
        email: `heatmap-tech-${unique()}@homecare.test`,
        fullName: 'KTV Heatmap',
        role: 'TECHNICIAN',
        passwordHash,
        technicianProfile: { create: {} },
      },
    });
    const tokens = app.get(TokenService);
    adminToken = await tokens.signAccessToken({ id: admin.id, role: 'ADMIN' }, randomUUID());
    customerToken = await tokens.signAccessToken(
      { id: customer.id, role: 'CUSTOMER' },
      randomUUID(),
    );
    technicianToken = await tokens.signAccessToken(
      { id: technician.id, role: 'TECHNICIAN' },
      randomUUID(),
    );

    const serviceA = await prisma.service.create({
      data: {
        code: `heatmap-a-${unique()}`,
        domain: 'CLEANING',
        title: 'Vệ sinh máy lạnh',
        subtitle: 'Dàn lạnh',
        description: 'Vệ sinh máy lạnh',
        basePrice: 180_000,
        durationMin: 60,
      },
    });
    const serviceB = await prisma.service.create({
      data: {
        code: `heatmap-b-${unique()}`,
        domain: 'REPAIR',
        title: 'Sửa ống nước',
        subtitle: 'Rò rỉ',
        description: 'Sửa ống nước',
        basePrice: 240_000,
        durationMin: 90,
      },
    });
    serviceAId = serviceA.id;
    serviceBId = serviceB.id;

    const recent = new Date(Date.now() - 2 * DAY_MS);
    const setHour = (hourUtc: number) => {
      const d = new Date(recent);
      d.setUTCHours(hourUtc, 0, 0, 0);
      return d;
    };
    // Quận 1 lúc 08:00 và 09:00 giờ VN (01:00, 02:00 UTC) — 2 lịch dịch vụ A.
    await createCompletedBooking({
      serviceId: serviceAId,
      lat: 10.7769,
      lng: 106.7009,
      scheduledStart: setHour(1),
    });
    await createCompletedBooking({
      serviceId: serviceAId,
      lat: 10.7771,
      lng: 106.7011,
      scheduledStart: setHour(2),
    });
    // Quận 7 lúc 10:00 giờ VN (03:00 UTC) — 1 lịch dịch vụ B.
    await createCompletedBooking({
      serviceId: serviceBId,
      lat: 10.734,
      lng: 106.721,
      scheduledStart: setHour(3),
    });
    // Bị hủy và lịch cũ ngoài khoảng ngày: không được tính.
    await createCompletedBooking({
      serviceId: serviceAId,
      lat: 10.7769,
      lng: 106.7009,
      scheduledStart: setHour(1),
      status: 'CANCELLED',
    });
    await createCompletedBooking({
      serviceId: serviceAId,
      lat: 10.7769,
      lng: 106.7009,
      scheduledStart: new Date(Date.now() - 100 * DAY_MS),
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('chặn ẩn danh (401) và sai vai trò (403)', async () => {
    await request(http).get(`${API}/admin/demand-heatmap`).expect(401);
    const customer = await request(http)
      .get(`${API}/admin/demand-heatmap`)
      .set(auth(customerToken))
      .expect(403);
    expect(customer.body.code).toBe('FORBIDDEN');
    await request(http).get(`${API}/admin/demand-heatmap`).set(auth(technicianToken)).expect(403);
  });

  it('từ chối query không hợp lệ (400)', async () => {
    await request(http).get(`${API}/admin/demand-heatmap?days=1`).set(auth(adminToken)).expect(400);
    await request(http)
      .get(`${API}/admin/demand-heatmap?extra=1`)
      .set(auth(adminToken))
      .expect(400);
    await request(http)
      .get(`${API}/admin/demand-heatmap?serviceId=not-uuid`)
      .set(auth(adminToken))
      .expect(400);
  });

  it('trả bản đồ nhiệt theo khu vực và khung giờ cho admin', async () => {
    // DB test dùng chung có thể còn lịch hoàn tất của suite khác: kiểm tra dạng phản hồi và
    // lọc theo dịch vụ của suite này để có số đếm chính xác.
    const general = await request(http)
      .get(`${API}/admin/demand-heatmap?days=30`)
      .set(auth(adminToken))
      .expect(200);
    const all = general.body as DemandHeatmapResponse;
    expect(all.days).toBe(30);
    expect(all.totalCompleted).toBeGreaterThanOrEqual(3);
    expect(all.byHour).toHaveLength(24);

    const response = await request(http)
      .get(`${API}/admin/demand-heatmap?days=30&serviceId=${serviceAId}`)
      .set(auth(adminToken))
      .expect(200);
    const body = response.body as DemandHeatmapResponse;
    expect(body.days).toBe(30);
    expect(body.totalCompleted).toBe(2);
    expect(body.byHour).toHaveLength(24);
    expect(body.byHour[8]).toBe(1);
    expect(body.byHour[9]).toBe(1);
    expect(body.byHour[10]).toBe(0);
    expect(body.areas).toHaveLength(1);
    expect(body.areas[0]).toMatchObject({ district: 'Quận 1', total: 2 });
    expect(body.areas[0]?.byHour[8]).toBe(1);
    expect(body.areas[0]?.byHour[9]).toBe(1);
    expect(body.cells).toHaveLength(1);
    expect(body.cells[0]).toMatchObject({ district: 'Quận 1', count: 2 });
    expect(body.maxCellCount).toBe(2);
  });

  it('lọc theo dịch vụ', async () => {
    const response = await request(http)
      .get(`${API}/admin/demand-heatmap?days=30&serviceId=${serviceBId}`)
      .set(auth(adminToken))
      .expect(200);
    const body = response.body as DemandHeatmapResponse;
    expect(body.totalCompleted).toBe(1);
    expect(body.areas).toHaveLength(1);
    expect(body.areas[0]).toMatchObject({ district: 'Quận 7', total: 1 });
    expect(body.byHour[10]).toBe(1);
  });
});
