import { randomUUID } from 'node:crypto';
import { TokenService } from '../src/modules/identity';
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

describe('Technician availability (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let customerId: string;
  let adminToken: string;
  let customerToken: string;
  let serviceId: string;

  const createTechnician = async (
    options: {
      skills?: ('CLEANING' | 'REPAIR' | 'APPLIANCE')[];
      serviceAreas?: string[];
      dispatchSuspended?: boolean;
      status?: 'ACTIVE' | 'LOCKED';
    } = {},
  ) => {
    const email = `tech-${unique()}@homecare.test`;
    const user = await prisma.user.create({
      data: {
        email,
        fullName: `Technician ${unique()}`,
        role: 'TECHNICIAN',
        status: options.status ?? 'ACTIVE',
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
        technicianProfile: {
          create: {
            skills: options.skills ?? ['CLEANING'],
            serviceAreas: options.serviceAreas ?? ['Quận 4'],
            dispatchSuspended: options.dispatchSuspended ?? false,
          },
        },
      },
    });
    if (user.status === 'LOCKED') return { id: user.id, name: user.fullName, token: '' };
    const auth = await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    return { id: user.id, name: user.fullName, token: (auth.body as AuthResponse).accessToken };
  };

  const createBooking = async (options: {
    technicianId?: string;
    status: 'PENDING_DISPATCH' | 'ASSIGNED';
    scheduledStart: Date;
    durationMin?: number;
  }) =>
    prisma.booking.create({
      data: {
        code: `HC-${unique()}`,
        customerId,
        technicianId: options.technicianId,
        serviceId,
        addressSnapshot: {
          line1: '12 Nguyễn Văn Linh',
          ward: 'Phường Tân Thuận',
          district: 'Quận 4',
        },
        lat: 10.7,
        lng: 106.7,
        scheduledStart: options.scheduledStart,
        scheduledEnd: new Date(
          options.scheduledStart.getTime() + (options.durationMin ?? 60) * 60_000,
        ),
        status: options.status,
        subtotal: 100_000,
        total: 100_000,
      },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    const customer = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({
        fullName: 'Khách HC-31',
        email: `customer-${unique()}@example.com`,
        password: PASSWORD,
      })
      .expect(201);
    const body = customer.body as AuthResponse;
    customerId = body.user.id;
    customerToken = body.accessToken;
    const admin = await prisma.user.create({
      data: {
        email: 'admin-' + unique() + '@example.com',
        fullName: 'Admin',
        passwordHash: 'unused',
        role: 'ADMIN',
      },
    });
    adminToken = await app
      .get(TokenService)
      .signAccessToken({ id: admin.id, role: 'ADMIN' }, randomUUID());
    const service = await prisma.service.create({
      data: {
        code: `TEST-${unique()}`,
        domain: 'CLEANING',
        title: 'Dọn dẹp HC-31',
        description: 'Dịch vụ kiểm thử',
        basePrice: 100_000,
        durationMin: 60,
      },
    });
    serviceId = service.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists only active, non-suspended technicians matching skill and area, without contacts', async () => {
    const area = `HC31-${unique()}`;
    const eligible = await createTechnician({ serviceAreas: [area] });
    await createTechnician({ serviceAreas: [area], dispatchSuspended: true });
    await createTechnician({ skills: ['REPAIR'], serviceAreas: [area] });
    await createTechnician({ serviceAreas: ['Quận 1'] });
    await createTechnician({ serviceAreas: [area], status: 'LOCKED' });

    const response = await request(http)
      .get(
        `${API}/technicians?skill=CLEANING&area=${encodeURIComponent(`12 Nguyen Van Linh, ${area}`)}`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(response.body.map((technician: { id: string }) => technician.id)).toEqual([eligible.id]);
    expect(response.body[0]).toMatchObject({
      name: eligible.name,
      domains: ['CLEANING'],
      area,
    });
    expect(JSON.stringify(response.body)).not.toMatch(/phone|email|@homecare\.test/i);
  });

  it('calculates slot capacity from skill, area, assignment overlap, and dispatch suspension', async () => {
    const area = `HC31-${unique()}`;
    const free = await createTechnician({ serviceAreas: [area] });
    const busy = await createTechnician({ serviceAreas: [area] });
    const suspended = await createTechnician({ serviceAreas: [area], dispatchSuspended: true });
    const start = new Date(Date.now() + 4 * 60 * 60 * 1000);
    await createBooking({
      technicianId: busy.id,
      status: 'ASSIGNED',
      scheduledStart: new Date(start.getTime() + 30 * 60_000),
    });

    const availability = () =>
      request(http)
        .get(`${API}/technician-availability`)
        .query({
          serviceId,
          area: `12 Nguyen Van Linh, ${area}`,
          scheduledStart: start.toISOString(),
        })
        .set('Authorization', `Bearer ${customerToken}`);
    const response = await availability().expect(200);
    expect(response.body).toMatchObject({ capacity: 1, available: true });
    expect(response.body).not.toHaveProperty('eligibleTechnicianIds');
    expect(response.body).not.toHaveProperty('bookedTechnicians');
    expect(JSON.stringify(response.body)).not.toContain(free.id);
    expect(JSON.stringify(response.body)).not.toContain(busy.id);
    expect(JSON.stringify(response.body)).not.toContain(suspended.id);
    expect(JSON.stringify(response.body)).not.toContain(busy.name);

    await createBooking({
      technicianId: free.id,
      status: 'ASSIGNED',
      scheduledStart: new Date(start.getTime() - 30 * 60_000),
    });
    const exhausted = await availability().expect(200);
    expect(exhausted.body).toMatchObject({ capacity: 0, available: false });
  });

  it('rejects invalid query fields, wrong roles, and times outside the booking window', async () => {
    const technician = await createTechnician();
    await request(http)
      .get(`${API}/technicians`)
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(403);
    await request(http)
      .get(`${API}/technicians?unexpected=true`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(http)
      .get(`${API}/technicians`)
      .set('Authorization', `Bearer ${technician.token}`)
      .expect(403);
    await request(http)
      .get(`${API}/technician-availability`)
      .query({
        serviceId,
        area: 'Quận 4',
        scheduledStart: new Date(Date.now() + 4 * 60 * 60_000).toISOString(),
        unexpected: true,
      })
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(400);
    const denied = await request(http)
      .get(`${API}/technician-availability`)
      .query({
        serviceId,
        area: 'Quận 4',
        scheduledStart: new Date(Date.now() + 4 * 60 * 60_000).toISOString(),
      })
      .set('Authorization', `Bearer ${technician.token}`)
      .expect(403);
    expect(denied.body.code).toBe('FORBIDDEN');

    const tooSoon = await request(http)
      .get(`${API}/technician-availability`)
      .query({
        serviceId,
        area: 'Quận 4',
        scheduledStart: new Date(Date.now() + 60 * 60_000).toISOString(),
      })
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(400);
    expect(tooSoon.body.code).toBe('BOOKING_TIME_INVALID');

    const tooLate = await request(http)
      .get(`${API}/technician-availability`)
      .query({
        serviceId,
        area: 'Quận 4',
        scheduledStart: new Date(Date.now() + 31 * 24 * 60 * 60_000).toISOString(),
      })
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(400);
    expect(tooLate.body.code).toBe('BOOKING_TIME_INVALID');
    await request(http).get(`${API}/technician-availability`).expect(401);
  });
});
