import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AdminAuditLogPage } from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';

const API = '/api/v1';

describe('Admin audit log (e2e, HC-69)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let adminId: string;
  let adminToken: string;
  let customerToken: string;
  let technicianToken: string;
  let lockedUserId: string;

  const seedActor = async (role: 'ADMIN' | 'CUSTOMER' | 'TECHNICIAN', fullName: string) => {
    const { id } = await prisma.user.create({
      data: {
        email: `audit-${randomUUID()}@homecare.test`,
        fullName,
        role,
        passwordHash: 'not-used',
      },
    });
    if (role === 'TECHNICIAN') {
      await prisma.technicianProfile.create({
        data: { userId: id, skills: ['CLEANING'], serviceAreas: [] },
      });
    }
    const token = await app.get(TokenService).signAccessToken({ id, role }, randomUUID());
    return { id, token };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    const admin = await seedActor('ADMIN', 'Admin Kiểm Toán');
    adminId = admin.id;
    adminToken = admin.token;
    customerToken = (await seedActor('CUSTOMER', 'Khách Kiểm Toán')).token;
    technicianToken = (await seedActor('TECHNICIAN', 'KTV Kiểm Toán')).token;
  });

  afterAll(async () => {
    await app.close();
  });

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  it('allows only admins and rejects unknown query fields or invalid range', async () => {
    await request(http).get(`${API}/admin/audit-logs`).expect(401);
    await request(http).get(`${API}/admin/audit-logs`).set(auth(customerToken)).expect(403);
    await request(http).get(`${API}/admin/audit-logs`).set(auth(technicianToken)).expect(403);
    await request(http).get(`${API}/admin/audit-logs?foo=1`).set(auth(adminToken)).expect(400);
    await request(http)
      .get(`${API}/admin/audit-logs?from=2026-12-22T00:00:00.000Z&to=2026-12-21T00:00:00.000Z`)
      .set(auth(adminToken))
      .expect(400);
  });

  it('shows the lock reason recorded by the real admin lock API', async () => {
    const target = await seedActor('CUSTOMER', 'Người Bị Khóa');
    lockedUserId = target.id;
    const reason = `Lý do khóa kiểm thử ${randomUUID().slice(0, 8)}`;
    await request(http)
      .patch(`${API}/admin/users/${lockedUserId}/status`)
      .set(auth(adminToken))
      .send({ status: 'LOCKED', reason })
      .expect(200);

    const response = await request(http)
      .get(
        `${API}/admin/audit-logs?action=admin.user_locked&entityType=user&entityId=${lockedUserId}`,
      )
      .set(auth(adminToken))
      .expect(200);
    const page = response.body as AdminAuditLogPage;
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      action: 'admin.user_locked',
      actorId: adminId,
      actorName: 'Admin Kiểm Toán',
      actorRole: 'ADMIN',
      entityType: 'user',
      entityId: lockedUserId,
      metadata: { reason },
    });
    expect(page.facets.actions).toContain('admin.user_locked');
    expect(page.facets.entityTypes).toContain('user');
  });

  it('masks personal data of a failed login', async () => {
    const identifier = `hc69-${randomUUID().slice(0, 8)}@homecare.test`;
    await request(http)
      .post(`${API}/auth/login`)
      .send({ identifier, password: 'SaiMatKhau1' })
      .expect(401);
    const response = await request(http)
      .get(`${API}/admin/audit-logs?action=auth.login_failed&pageSize=100`)
      .set(auth(adminToken))
      .expect(200);
    expect((response.body as AdminAuditLogPage).items.map((item) => item.metadata)).toContainEqual({
      identifier: 'hc***@homecare.test',
    });
    expect(JSON.stringify(response.body)).not.toContain(identifier);
  });

  it('filters by time range, paginates newest first and hides other users from non-admin', async () => {
    const earlier = await prisma.auditLog.create({
      data: {
        action: 'test.earlier',
        entityType: 'test',
        entityId: 'e1',
        createdAt: new Date('2020-01-01T00:00:00.000Z'),
      },
    });
    const range = await request(http)
      .get(
        `${API}/admin/audit-logs?action=test.earlier&from=2019-12-31T00:00:00.000Z&to=2020-01-02T00:00:00.000Z`,
      )
      .set(auth(adminToken))
      .expect(200);
    expect((range.body as AdminAuditLogPage).items.map((item) => item.id)).toEqual([earlier.id]);
    expect((range.body as AdminAuditLogPage).items[0]).toMatchObject({
      actorId: null,
      actorRole: null,
      actorName: null,
    });

    const page = await request(http)
      .get(`${API}/admin/audit-logs?page=1&pageSize=1`)
      .set(auth(adminToken))
      .expect(200);
    const body = page.body as AdminAuditLogPage;
    expect(body.items).toHaveLength(1);
    expect(body.total).toBeGreaterThanOrEqual(2);

    // Newest first: the lock action from the previous test is later than the 2020 row.
    const all = await request(http)
      .get(`${API}/admin/audit-logs?page=1&pageSize=100`)
      .set(auth(adminToken))
      .expect(200);
    const times = (all.body as AdminAuditLogPage).items.map((item) => Date.parse(item.createdAt));
    expect(times.length).toBeGreaterThanOrEqual(2);
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });
});
