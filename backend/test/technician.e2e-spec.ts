import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse } from '@homecare/shared';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('Technician jobs (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let customerId: string;
  let serviceId: string;

  const registerCustomer = async () => {
    const response = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({
        fullName: 'Khách kiểm thử',
        email: `customer-${unique()}@example.com`,
        password: PASSWORD,
      })
      .expect(201);
    return response.body as AuthResponse;
  };

  const createTechnician = async (withProfile = true) => {
    const email = `tech-${unique()}@homecare.test`;
    const user = await prisma.user.create({
      data: {
        email,
        fullName: 'Kỹ thuật viên kiểm thử',
        role: 'TECHNICIAN',
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
        ...(withProfile ? { technicianProfile: { create: {} } } : {}),
      },
    });
    const auth = await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    return { id: user.id, token: (auth.body as AuthResponse).accessToken };
  };

  const createBooking = async (
    options: {
      technicianId?: string;
      status?: 'ASSIGNED' | 'COMPLETED' | 'CANCELLED';
      scheduledStart?: Date;
      completedAt?: Date;
    } = {},
  ) => {
    const scheduledStart = options.scheduledStart ?? new Date(Date.now() + 60 * 60 * 1000);
    const booking = await prisma.booking.create({
      data: {
        code: `HC-${unique()}`,
        customerId,
        technicianId: options.technicianId,
        serviceId,
        addressSnapshot: {
          label: 'Nhà',
          line1: '12 Đường A',
          ward: 'Phường 1',
          district: 'Quận 1',
          city: 'TP.HCM',
          phone: '0900000000',
          email: 'customer@example.com',
        },
        lat: 10.77,
        lng: 106.7,
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + 60 * 60 * 1000),
        status: options.status ?? 'ASSIGNED',
        paymentMethod: 'CASH',
        subtotal: 100_000,
        total: 100_000,
      },
    });
    if (options.completedAt) {
      await prisma.bookingStatusHistory.create({
        data: {
          bookingId: booking.id,
          from: 'IN_PROGRESS',
          to: 'COMPLETED',
          createdAt: options.completedAt,
        },
      });
    }
    return booking;
  };

  const jobs = (token: string, query = '') =>
    request(http).get(`${API}/technician/jobs${query}`).set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    const customer = await registerCustomer();
    customerId = customer.user.id;
    const service = await prisma.service.create({
      data: {
        code: `TEST-${unique()}`,
        domain: 'CLEANING',
        title: 'Dọn dẹp kiểm thử',
        description: 'Dịch vụ kiểm thử e2e',
        basePrice: 100_000,
        durationMin: 60,
      },
    });
    serviceId = service.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects anonymous and non-technician requests', async () => {
    await jobs('').expect(401);
    const customer = await registerCustomer();
    const denied = await jobs(customer.accessToken).expect(403);
    expect(denied.body.code).toBe('FORBIDDEN');
  });

  it('returns only the authenticated technician assignments and active jobs by default', async () => {
    const assignedTech = await createTechnician();
    const otherTech = await createTechnician();
    const own = await createBooking({ technicianId: assignedTech.id });
    await createBooking({ technicianId: otherTech.id });
    await createBooking({ technicianId: assignedTech.id, status: 'COMPLETED' });
    await createBooking({ technicianId: assignedTech.id, status: 'CANCELLED' });

    const other = await jobs(otherTech.token).expect(200);
    expect(other.body.map((job: { id: string }) => job.id)).not.toContain(own.id);
    const response = await jobs(assignedTech.token).expect(200);
    expect(response.body.map((job: { id: string }) => job.id)).toContain(own.id);
    expect(response.body).toHaveLength(1);
    expect(JSON.stringify(response.body)).not.toContain('0900000000');
    expect(JSON.stringify(response.body)).not.toContain('customer@example.com');
  });

  it('returns only pending, unexpired offers with offer-level customer details', async () => {
    const technician = await createTechnician();
    const valid = await createBooking();
    const expired = await createBooking();
    const accepted = await createBooking();
    await prisma.dispatchOffer.createMany({
      data: [
        {
          bookingId: valid.id,
          technicianId: technician.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 60_000),
        },
        {
          bookingId: expired.id,
          technicianId: technician.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() - 60_000),
        },
        {
          bookingId: accepted.id,
          technicianId: technician.id,
          status: 'ACCEPTED',
          expiresAt: new Date(Date.now() + 60_000),
        },
      ],
    });

    const response = await jobs(technician.token, '?status=OFFERED').expect(200);
    expect(response.body.map((job: { id: string }) => job.id)).toEqual([valid.id]);
    expect(response.body[0].customer).toMatchObject({
      fullName: null,
      address: null,
      ward: 'Phường 1',
    });
    expect(JSON.stringify(response.body)).not.toContain('12 Đường A');
    expect(JSON.stringify(response.body)).not.toContain('0900000000');
  });

  it('validates status strictly and returns a specific missing-profile code', async () => {
    const technician = await createTechnician();
    const invalid = await jobs(technician.token, '?status=bogus').expect(400);
    expect(invalid.body.code).toBe('VALIDATION_FAILED');
    await jobs(technician.token, '?unexpected=true').expect(400);

    const withoutProfile = await createTechnician(false);
    const missing = await jobs(withoutProfile.token).expect(404);
    expect(missing.body.code).toBe('TECHNICIAN_PROFILE_MISSING');
  });

  it('filters completed jobs and hides name and street after 24 hours', async () => {
    const technician = await createTechnician();
    const completed = await createBooking({
      technicianId: technician.id,
      status: 'COMPLETED',
      completedAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    await createBooking({ technicianId: technician.id, status: 'CANCELLED' });

    const response = await jobs(technician.token, '?status=COMPLETED').expect(200);
    expect(response.body.map((job: { id: string }) => job.id)).toEqual([completed.id]);
    expect(response.body[0].customer).toMatchObject({
      fullName: null,
      address: null,
      ward: 'Phường 1',
      district: 'Quận 1',
    });
  });

  it('paginates by the last booking id and respects the requested limit', async () => {
    const technician = await createTechnician();
    const first = await createBooking({
      technicianId: technician.id,
      scheduledStart: new Date(Date.now() + 60 * 60 * 1000),
    });
    const second = await createBooking({
      technicianId: technician.id,
      scheduledStart: new Date(Date.now() + 2 * 60 * 60 * 1000),
    });

    const page1 = await jobs(technician.token, '?limit=1').expect(200);
    expect(page1.body).toHaveLength(1);
    expect(page1.body[0].id).toBe(first.id);
    const page2 = await jobs(technician.token, `?limit=1&cursor=${page1.body[0].id}`).expect(200);
    expect(page2.body.map((job: { id: string }) => job.id)).toEqual([second.id]);
    await jobs(technician.token, `?status=COMPLETED&cursor=${page1.body[0].id}`).expect(404);
  });
});
