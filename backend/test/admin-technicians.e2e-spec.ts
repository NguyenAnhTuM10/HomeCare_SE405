import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AdminTechnicianView, AuthResponse } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('Admin technicians (e2e, HC-42)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let adminToken: string;
  let customerToken: string;
  let customerEmail: string;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const newTechPayload = (overrides: Record<string, unknown> = {}) => ({
    fullName: 'Thợ Kiểm Thử',
    email: `tech-${unique()}@homecare.test`,
    phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
    password: PASSWORD,
    skills: ['CLEANING', 'APPLIANCE'],
    serviceAreas: ['Quận 7', 'Nhà Bè'],
    experienceYears: 3,
    ...overrides,
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    const passwords = app.get(PasswordService);

    const adminEmail = `admin-tech-${unique()}@homecare.test`;
    await prisma.user.create({
      data: {
        email: adminEmail,
        fullName: 'Admin Test',
        role: 'ADMIN',
        passwordHash: await passwords.hash(PASSWORD),
      },
    });
    const adminLogin = await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: adminEmail, password: PASSWORD })
      .expect(200);
    adminToken = (adminLogin.body as AuthResponse).accessToken;

    customerEmail = `customer-tech-${unique()}@homecare.test`;
    const customer = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName: 'Khách Kiểm Thử', email: customerEmail, password: PASSWORD })
      .expect(201);
    customerToken = (customer.body as AuthResponse).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('requires the ADMIN role', async () => {
    await request(http).post(`${API}/admin/technicians`).send(newTechPayload()).expect(401);
    await request(http)
      .post(`${API}/admin/technicians`)
      .set(auth(customerToken))
      .send(newTechPayload())
      .expect(403);
    await request(http).get(`${API}/admin/technicians`).set(auth(customerToken)).expect(403);
  });

  it('creates a technician account with a generated TECH code, skills and areas', async () => {
    const payload = newTechPayload();
    const response = await request(http)
      .post(`${API}/admin/technicians`)
      .set(auth(adminToken))
      .send(payload)
      .expect(201);
    const body = response.body as AdminTechnicianView;
    expect(body.technicianCode).toMatch(/^TECH-\d{3,}$/);
    expect(body.status).toBe('ACTIVE');
    expect(body.loginLocked).toBe(false);
    expect(body.dispatchSuspended).toBe(false);
    expect(body.skills).toEqual(['CLEANING', 'APPLIANCE']);
    expect(body.serviceAreas).toEqual(['Quận 7', 'Nhà Bè']);

    // The technician logs in with the TECH code and the initial password.
    const login = await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: body.technicianCode, password: PASSWORD })
      .expect(200);
    expect((login.body as AuthResponse).user.role).toBe('TECHNICIAN');

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'admin.technician_created', entityId: body.id },
    });
    expect(audit).not.toBeNull();
    const outbox = await prisma.outboxEvent.findFirst({
      where: { type: 'technician.created', aggregateId: body.id },
    });
    expect(outbox).not.toBeNull();
  });

  it('rejects email and phone that already belong to a customer account (ACC-6)', async () => {
    const byEmail = await request(http)
      .post(`${API}/admin/technicians`)
      .set(auth(adminToken))
      .send(newTechPayload({ email: customerEmail }))
      .expect(409);
    expect(byEmail.body.code).toBe('TECHNICIAN_IDENTIFIER_TAKEN');

    const customer = await prisma.user.findUniqueOrThrow({ where: { email: customerEmail } });
    await prisma.user.update({ where: { id: customer.id }, data: { phone: '0912345678' } });
    const byPhone = await request(http)
      .post(`${API}/admin/technicians`)
      .set(auth(adminToken))
      .send(newTechPayload({ phone: '0912345678' }))
      .expect(409);
    expect(byPhone.body.code).toBe('TECHNICIAN_IDENTIFIER_TAKEN');
  });

  it('validates the body strictly', async () => {
    const response = await request(http)
      .post(`${API}/admin/technicians`)
      .set(auth(adminToken))
      .send(newTechPayload({ role: 'ADMIN' }))
      .expect(400);
    expect(response.body.code).toBe('VALIDATION_FAILED');
  });

  it('lists with status filters and updates skills and areas', async () => {
    const payload = newTechPayload({ fullName: `Thợ Lọc ${unique()}` });
    const created = (
      await request(http)
        .post(`${API}/admin/technicians`)
        .set(auth(adminToken))
        .send(payload)
        .expect(201)
    ).body as AdminTechnicianView;
    const term = created.email ?? created.technicianCode;

    const active = await request(http)
      .get(`${API}/admin/technicians`)
      .query({ q: term, status: 'ACTIVE' })
      .set(auth(adminToken))
      .expect(200);
    expect(active.body.items).toHaveLength(1);
    expect(active.body.items[0].id).toBe(created.id);

    // Lock the login (admin) and check the separate status filter.
    await request(http)
      .patch(`${API}/admin/users/${created.id}/status`)
      .set(auth(adminToken))
      .send({ status: 'LOCKED', reason: 'Kiểm thử khóa đăng nhập' })
      .expect(200);

    const locked = await request(http)
      .get(`${API}/admin/technicians`)
      .query({ q: term, status: 'LOCKED' })
      .set(auth(adminToken))
      .expect(200);
    expect(locked.body.items).toHaveLength(1);
    expect(locked.body.items[0].status).toBe('LOCKED');

    const activeAfter = await request(http)
      .get(`${API}/admin/technicians`)
      .query({ q: term, status: 'ACTIVE' })
      .set(auth(adminToken))
      .expect(200);
    expect(activeAfter.body.items).toHaveLength(0);

    const updated = await request(http)
      .patch(`${API}/admin/technicians/${created.id}`)
      .set(auth(adminToken))
      .send({
        // Admin phải cấp được kỹ năng Kiểm định, nếu không ca kiểm định đồ cũ không có thợ nhận.
        skills: ['REPAIR', 'INSPECTION'],
        serviceAreas: ['Quận 1'],
        experienceYears: 5,
        reason: 'Cập nhật năng lực kiểm thử',
      })
      .expect(200);
    expect(updated.body.skills).toEqual(['REPAIR', 'INSPECTION']);
    expect(updated.body.serviceAreas).toEqual(['Quận 1']);
    expect(updated.body.experienceYears).toBe(5);
  });
});
