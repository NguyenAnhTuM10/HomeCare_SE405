import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AdminKpiBookingsResponse, AdminKpiMetric, AdminKpiResponse } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const FROM = '2025-03-01T00:00:00.000Z';
const TO = '2025-03-04T17:00:00.000Z';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('Admin KPI API (e2e, HC-129)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let adminToken: string;
  let customerToken: string;
  let technicianToken: string;
  const codes = {
    b1: `KPI-B1-${unique()}`,
    b2: `KPI-B2-${unique()}`,
    b3: `KPI-B3-${unique()}`,
    b4: `KPI-B4-${unique()}`,
  };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);

    const [admin, customer, technician] = await Promise.all([
      prisma.user.create({
        data: {
          email: `kpi-admin-${unique()}@homecare.test`,
          fullName: 'Admin KPI',
          role: 'ADMIN',
          passwordHash,
        },
      }),
      prisma.user.create({
        data: {
          email: `kpi-customer-${unique()}@example.com`,
          fullName: 'Khách KPI',
          role: 'CUSTOMER',
          passwordHash,
        },
      }),
      prisma.user.create({
        data: {
          email: `kpi-tech-${unique()}@homecare.test`,
          fullName: 'KTV KPI',
          role: 'TECHNICIAN',
          passwordHash,
        },
      }),
    ]);
    await prisma.technicianProfile.create({
      data: { userId: technician.id, skills: [], serviceAreas: [] },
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
    const service = await prisma.service.create({
      data: {
        code: `kpi-service-${unique()}`,
        domain: 'CLEANING',
        title: 'Vệ sinh máy lạnh',
        subtitle: 'Dàn lạnh',
        description: 'Vệ sinh máy lạnh',
        basePrice: 180_000,
        durationMin: 60,
      },
    });

    const createBooking = (data: {
      code: string;
      status: 'COMPLETED' | 'CANCELLED';
      createdAt: Date;
      scheduledStart: Date;
      parentBookingId?: string;
      arrivedAt?: Date;
      assignedAt?: Date;
    }) =>
      prisma.booking.create({
        data: {
          code: data.code,
          customerId: customer.id,
          technicianId: data.status === 'CANCELLED' ? null : technician.id,
          serviceId: service.id,
          status: data.status,
          paymentStatus: 'PAID',
          scheduledStart: data.scheduledStart,
          scheduledEnd: new Date(data.scheduledStart.getTime() + 60 * 60 * 1000),
          addressSnapshot: {
            label: 'Nhà mẫu',
            line1: '12 Nguyễn Du',
            ward: 'Bến Nghé',
            district: 'Quận 1',
            city: 'TP.HCM',
          },
          lat: 10.78,
          lng: 106.7,
          subtotal: 180_000,
          total: 195_000,
          createdAt: data.createdAt,
          parentBookingId: data.parentBookingId ?? null,
          statusHistory: {
            create: [
              ...(data.assignedAt
                ? [
                    {
                      from: 'PENDING_DISPATCH' as const,
                      to: 'ASSIGNED' as const,
                      actorId: technician.id,
                      actorRole: 'TECHNICIAN' as const,
                      createdAt: data.assignedAt,
                    },
                  ]
                : []),
              ...(data.arrivedAt
                ? [
                    {
                      from: 'EN_ROUTE' as const,
                      to: 'ARRIVED' as const,
                      actorId: technician.id,
                      actorRole: 'TECHNICIAN' as const,
                      createdAt: data.arrivedAt,
                    },
                  ]
                : []),
            ],
          },
        },
      });

    const b1 = await createBooking({
      code: codes.b1,
      status: 'COMPLETED',
      createdAt: new Date('2025-03-01T08:00:00.000Z'),
      scheduledStart: new Date('2025-03-02T01:00:00.000Z'),
      assignedAt: new Date('2025-03-01T08:02:00.000Z'),
      arrivedAt: new Date('2025-03-02T00:55:00.000Z'),
    });
    await createBooking({
      code: codes.b2,
      status: 'CANCELLED',
      createdAt: new Date('2025-03-02T08:00:00.000Z'),
      scheduledStart: new Date('2025-03-03T01:00:00.000Z'),
    });
    const b3 = await createBooking({
      code: codes.b3,
      status: 'COMPLETED',
      createdAt: new Date('2025-03-03T08:00:00.000Z'),
      scheduledStart: new Date('2025-03-04T01:00:00.000Z'),
      assignedAt: new Date('2025-03-03T08:04:00.000Z'),
      arrivedAt: new Date('2025-03-04T01:25:00.000Z'),
    });
    await createBooking({
      code: codes.b4,
      status: 'COMPLETED',
      createdAt: new Date('2025-03-04T08:00:00.000Z'),
      scheduledStart: new Date('2025-03-05T01:00:00.000Z'),
      parentBookingId: b1.id,
      assignedAt: new Date('2025-03-04T08:01:00.000Z'),
      arrivedAt: new Date('2025-03-05T00:55:00.000Z'),
    });
    await prisma.bookingReview.createMany({
      data: [
        { bookingId: b1.id, technicianId: technician.id, stars: 5, comment: 'Tốt' },
        { bookingId: b3.id, technicianId: technician.id, stars: 3, comment: 'Ổn' },
      ],
    });
    await prisma.dispute.create({
      data: {
        bookingId: b1.id,
        customerId: customer.id,
        technicianId: technician.id,
        kind: 'SERVICE_QUALITY',
        description: 'Khiếu nại kiểm thử KPI',
        photoKeys: [],
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('chặn ẩn danh (401) và sai vai trò (403) — chỉ ADMIN gọi được (AC2)', async () => {
    await request(http).get(`${API}/admin/kpi?from=${FROM}&to=${TO}`).expect(401);
    const customer = await request(http)
      .get(`${API}/admin/kpi?from=${FROM}&to=${TO}`)
      .set(auth(customerToken))
      .expect(403);
    expect(customer.body.code).toBe('FORBIDDEN');
    await request(http)
      .get(`${API}/admin/kpi?from=${FROM}&to=${TO}`)
      .set(auth(technicianToken))
      .expect(403);
    await request(http)
      .get(`${API}/admin/kpi/bookings?from=${FROM}&to=${TO}&metric=total`)
      .set(auth(customerToken))
      .expect(403);
  });

  it('từ chối query không hợp lệ (400)', async () => {
    await request(http)
      .get(`${API}/admin/kpi?from=${TO}&to=${FROM}`)
      .set(auth(adminToken))
      .expect(400);
    await request(http)
      .get(`${API}/admin/kpi?from=${FROM}&to=${TO}&extra=1`)
      .set(auth(adminToken))
      .expect(400);
    await request(http)
      .get(`${API}/admin/kpi/bookings?from=${FROM}&to=${TO}&metric=unknown`)
      .set(auth(adminToken))
      .expect(400);
  });

  it('trả KPI khớp dữ liệu đã biết trước (AC1)', async () => {
    const response = await request(http)
      .get(`${API}/admin/kpi?from=${FROM}&to=${TO}`)
      .set(auth(adminToken))
      .expect(200);
    const body = response.body as AdminKpiResponse;
    expect(body.from).toBe(FROM);
    expect(body.to).toBe(TO);
    expect(body.totals).toEqual({
      totalBookings: 4,
      cancelledBookings: 1,
      cancelRate: 0.25,
      acceptedBookings: 3,
      averageAcceptSeconds: 140,
      arrivedBookings: 3,
      onTimeBookings: 2,
      onTimeRate: 0.6667,
      disputedBookings: 1,
      complaintRate: 0.25,
      redoBookings: 1,
      redoRate: 0.25,
      ratingCount: 2,
      averageRating: 4,
    });
    expect(body.daily).toHaveLength(4);
    expect(body.daily[0]).toMatchObject({
      date: '2025-03-01',
      totalBookings: 1,
      completedBookings: 1,
      arrivedBookings: 1,
      onTimeBookings: 1,
      averageRating: 5,
    });
    expect(body.daily[1]).toMatchObject({
      date: '2025-03-02',
      totalBookings: 1,
      cancelledBookings: 1,
      averageRating: null,
    });
    expect(body.daily[2]).toMatchObject({
      date: '2025-03-03',
      totalBookings: 1,
      completedBookings: 1,
      onTimeBookings: 0,
      averageRating: 3,
    });
    expect(body.daily[3]).toMatchObject({
      date: '2025-03-04',
      totalBookings: 1,
      completedBookings: 1,
      onTimeBookings: 1,
      averageRating: null,
    });
  });

  it('trả đúng danh sách đơn gốc theo từng chỉ số', async () => {
    const get = (metric: AdminKpiMetric) =>
      request(http)
        .get(`${API}/admin/kpi/bookings?from=${FROM}&to=${TO}&metric=${metric}`)
        .set(auth(adminToken))
        .expect(200);

    const total = (await get('total')).body as AdminKpiBookingsResponse;
    expect(total.total).toBe(4);
    expect(total.items.map((item) => item.code)).toEqual([codes.b4, codes.b3, codes.b2, codes.b1]);
    expect(total.items.find((item) => item.code === codes.b1)).toMatchObject({
      customerName: 'Khách KPI',
      serviceTitle: 'Vệ sinh máy lạnh',
    });

    const cancelled = (await get('cancelled')).body as AdminKpiBookingsResponse;
    expect(cancelled.items.map((item) => item.code)).toEqual([codes.b2]);

    const complaint = (await get('complaint')).body as AdminKpiBookingsResponse;
    expect(complaint.items.map((item) => item.code)).toEqual([codes.b1]);
    expect(complaint.items[0]?.note).toBe('Có khiếu nại');

    const redo = (await get('redo')).body as AdminKpiBookingsResponse;
    expect(redo.items.map((item) => item.code)).toEqual([codes.b4]);
    expect(redo.items[0]?.note).toBe('Ca làm lại');

    const rating = (await get('rating')).body as AdminKpiBookingsResponse;
    expect(rating.items.map((item) => item.code)).toEqual([codes.b3, codes.b1]);
    expect(rating.items.map((item) => item.note)).toEqual(['3 sao', '5 sao']);

    const onTime = (await get('on-time')).body as AdminKpiBookingsResponse;
    expect(onTime.items.map((item) => item.code)).toEqual([codes.b4, codes.b3, codes.b1]);
    expect(onTime.items.map((item) => item.note)).toEqual(['Đúng giờ', 'Trễ 25 phút', 'Đúng giờ']);

    const accept = (await get('accept')).body as AdminKpiBookingsResponse;
    expect(accept.items.map((item) => item.code)).toEqual([codes.b4, codes.b3, codes.b1]);
    expect(accept.items.map((item) => item.note)).toEqual([
      'Nhận ca sau 60 giây',
      'Nhận ca sau 240 giây',
      'Nhận ca sau 120 giây',
    ]);
  });
});
