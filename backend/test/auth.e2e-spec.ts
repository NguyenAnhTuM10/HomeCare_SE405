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
/** Each run (and each test) gets its own client IP, so Redis lockout counters never leak between them. */
const run = Math.floor(Math.random() * 200) + 20;
const ipOf = (n: number) => `198.18.${run}.${n}`;

describe('Identity (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let adminToken: string;

  const registerMobile = async (email = `user-${unique()}@example.com`) => {
    const res = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName: 'Người Dùng Test', email, password: PASSWORD })
      .expect(201);
    return res.body as AuthResponse;
  };

  const loginMobile = (identifier: string, password = PASSWORD, ip?: string) => {
    const req = request(http).post(`${API}/auth/login`).set('x-client-type', 'mobile');
    if (ip) req.set('X-Forwarded-For', ip);
    return req.send({ identifier, password });
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    const adminEmail = `admin-${unique()}@homecare.test`;
    await prisma.user.create({
      data: {
        email: adminEmail,
        fullName: 'Admin Test',
        role: 'ADMIN',
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
      },
    });
    adminToken = ((await loginMobile(adminEmail)).body as AuthResponse).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('exposes liveness and readiness probes for the load balancer', async () => {
    await request(http).get('/health/live').expect(200);
    const ready = await request(http).get('/health/ready').expect(200);
    expect(ready.body.info).toMatchObject({ database: { status: 'up' }, redis: { status: 'up' } });
  });

  it('sends security headers, including a Content-Security-Policy, on every response', async () => {
    const res = await request(http).get('/health/live').expect(200);
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('rejects anonymous access with the shared error shape', async () => {
    const res = await request(http).get(`${API}/auth/me`).expect(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'UNAUTHENTICATED' });
    expect(res.body.requestId).toEqual(expect.any(String));
    await request(http).get(`${API}/auth/me`).set('Authorization', 'Bearer not-a-jwt').expect(401);
  });

  it('never leaks framework error text such as the requested route', async () => {
    const unknown = await request(http).get(`${API}/does-not-exist`).expect(404);
    expect(unknown.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    expect(unknown.body.message).not.toMatch(/Cannot GET|does-not-exist/);

    const badJson = await request(http)
      .post(`${API}/auth/login`)
      .set('Content-Type', 'application/json')
      .send('{"identifier":')
      .expect(400);
    expect(badJson.body.code).toBe('VALIDATION_FAILED');
    expect(badJson.body.message).not.toMatch(/JSON|Unexpected/);
  });

  it('registers a customer and returns a working access token', async () => {
    const body = await registerMobile();
    expect(body.user.role).toBe('CUSTOMER');
    expect(body.refreshToken).toEqual(expect.any(String));
    const me = await request(http)
      .get(`${API}/auth/me`)
      .set('Authorization', `Bearer ${body.accessToken}`)
      .expect(200);
    expect(me.body.id).toBe(body.user.id);
  });

  it('gives web clients the refresh token only as an httpOnly SameSite=Strict cookie', async () => {
    const res = await request(http)
      .post(`${API}/auth/register`)
      .send({ fullName: 'Web User', email: `web-${unique()}@example.com`, password: PASSWORD })
      .expect(201);
    expect(res.body.refreshToken).toBeUndefined();
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).join(';');
    expect(cookie).toMatch(/hc_rt=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);

    const rt = /hc_rt=([^;]+)/.exec(cookie)![1];
    const refreshed = await request(http)
      .post(`${API}/auth/refresh`)
      .set('Cookie', `hc_rt=${rt}`)
      .expect(200);
    expect(refreshed.body.accessToken).toEqual(expect.any(String));
  });

  it('rejects a duplicate email', async () => {
    const email = `dup-${unique()}@example.com`;
    await registerMobile(email);
    const res = await request(http)
      .post(`${API}/auth/register`)
      .send({ fullName: 'Dup', email, password: PASSWORD })
      .expect(409);
    expect(res.body.code).toBe('AUTH_EMAIL_TAKEN');
  });

  it('rejects unknown fields (no mass assignment, e.g. self-promoting to ADMIN)', async () => {
    const res = await request(http)
      .post(`${API}/auth/register`)
      .send({
        fullName: 'Hacker',
        email: `h-${unique()}@example.com`,
        password: PASSWORD,
        role: 'ADMIN',
      })
      .expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details).toEqual(expect.any(Array));
  });

  it('locks out one (account, IP) pair after 5 wrong passwords, not the owner on other IPs', async () => {
    const { user } = await registerMobile();
    const attackerIp = ipOf(10);
    for (let i = 0; i < 5; i += 1) {
      const res = await loginMobile(user.email!, 'WrongPass1', attackerIp);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('AUTH_INVALID_CREDENTIALS');
    }
    // The attacker's own pair is locked, even with the right password ...
    const locked = await loginMobile(user.email!, PASSWORD, attackerIp);
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('RATE_LIMITED');

    // ... but the real owner, on their own address, still signs in: no cross-IP denial of service.
    await loginMobile(user.email!, PASSWORD, ipOf(11)).expect(200);
  });

  it('lets an admin remove the temporary login lock, with audit + outbox', async () => {
    const { user } = await registerMobile();
    const attackerIp = ipOf(20);
    for (let i = 0; i < 5; i += 1) await loginMobile(user.email!, 'WrongPass1', attackerIp);
    await loginMobile(user.email!, PASSWORD, attackerIp).expect(429);

    const listed = await request(http)
      .get(`${API}/admin/users?q=${encodeURIComponent(user.email!)}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(listed.body.items[0]).toMatchObject({ id: user.id, loginLocked: true });

    const cleared = await request(http)
      .post(`${API}/admin/users/${user.id}/login-lock/clear`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Người dùng báo bị khóa tạm nhầm' })
      .expect(200);
    expect(cleared.body).toMatchObject({ userId: user.id, cleared: true, loginLocked: false });

    // The very pair that was locked can sign in again immediately.
    await loginMobile(user.email!, PASSWORD, attackerIp).expect(200);

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: user.id, action: 'admin.login_lock_cleared' },
    });
    expect(audit?.metadata).toMatchObject({ reason: 'Người dùng báo bị khóa tạm nhầm' });
    const event = await prisma.outboxEvent.findFirst({
      where: { aggregateId: user.id, type: 'identity.login_lock_cleared' },
    });
    expect(event).not.toBeNull();
  });

  it('clears the temporary lock when an admin unlocks the account', async () => {
    const { user } = await registerMobile();
    const clientIp = ipOf(30);
    for (let i = 0; i < 5; i += 1) await loginMobile(user.email!, 'WrongPass1', clientIp);
    await loginMobile(user.email!, PASSWORD, clientIp).expect(429);

    const setStatus = (status: 'LOCKED' | 'ACTIVE') =>
      request(http)
        .patch(`${API}/admin/users/${user.id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status, reason: 'Khách hàng gọi tổng đài báo khóa nhầm' })
        .expect(200);

    await setStatus('LOCKED');
    await setStatus('ACTIVE');
    await loginMobile(user.email!, PASSWORD, clientIp).expect(200);
  });

  it('does not report an account unlocked while a racing failed login still blocks it', async () => {
    const { user } = await registerMobile();
    const lockedIp = ipOf(40);
    const racingIp = ipOf(41);
    for (let i = 0; i < 5; i += 1) await loginMobile(user.email!, 'WrongPass1', lockedIp);
    // Four failures already: the racing request below adds the fifth and locks its pair.
    for (let i = 0; i < 4; i += 1) await loginMobile(user.email!, 'WrongPass1', racingIp);

    const [, cleared] = await Promise.all([
      loginMobile(user.email!, 'WrongPass1', racingIp),
      request(http)
        .post(`${API}/admin/users/${user.id}/login-lock/clear`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'Gỡ khóa trong lúc có lượt đăng nhập sai' })
        .expect(200),
    ]);
    expect(cleared.status).toBe(200);

    const listed = await request(http)
      .get(`${API}/admin/users?q=${encodeURIComponent(user.email!)}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const adminSaysLocked = listed.body.items[0].loginLocked as boolean;

    // If the console says the lock is gone, that address must not still answer 429: reading the IP
    // set and deleting its counters has to be one atomic Redis operation.
    const after = await loginMobile(user.email!, PASSWORD, racingIp);
    if (!adminSaysLocked) expect(after.status).not.toBe(429);
  });

  it('keeps non-admins out of the login-lock admin routes', async () => {
    const { user, accessToken } = await registerMobile();
    const res = await request(http)
      .post(`${API}/admin/users/${user.id}/login-lock/clear`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ reason: 'Tôi tự mở khóa cho mình' })
      .expect(403);
    expect(res.body.code).toBe('FORBIDDEN');

    const invalid = await request(http)
      .post(`${API}/admin/users/${user.id}/login-lock/clear`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Lý do hợp lệ', extra: 'unexpected' })
      .expect(400);
    expect(invalid.body.code).toBe('VALIDATION_FAILED');
  });

  it('rotates refresh tokens and kills the session when an old token is replayed', async () => {
    const first = await registerMobile();
    const rotate = (refreshToken: string) =>
      request(http)
        .post(`${API}/auth/refresh`)
        .set('x-client-type', 'mobile')
        .send({ refreshToken });

    const second = await rotate(first.refreshToken!).expect(200);
    const rt2 = (second.body as AuthResponse).refreshToken!;
    expect(rt2).not.toEqual(first.refreshToken);

    const replay = await rotate(first.refreshToken!).expect(401);
    expect(replay.body.code).toBe('AUTH_REFRESH_REUSED');

    // The thief's replay revoked everything: the legitimate newer token and access token die too
    const afterTheft = await rotate(rt2).expect(401);
    expect(afterTheft.body.code).toBe('AUTH_REFRESH_INVALID');
    await request(http)
      .get(`${API}/auth/me`)
      .set('Authorization', `Bearer ${(second.body as AuthResponse).accessToken}`)
      .expect(401);
  });

  it('logout revokes the access token immediately (on every replica, via Redis)', async () => {
    const { accessToken } = await registerMobile();
    await request(http)
      .post(`${API}/auth/logout`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(204);
    await request(http)
      .get(`${API}/auth/me`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);
  });

  it('keeps customers out of admin routes', async () => {
    const { accessToken } = await registerMobile();
    const res = await request(http)
      .get(`${API}/admin/users`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);
    expect(res.body.code).toBe('FORBIDDEN');

    const list = await request(http)
      .get(`${API}/admin/users?role=CUSTOMER&pageSize=5`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    expect(list.body.items[0]).not.toHaveProperty('passwordHash');
  });

  it('locking an account ends its sessions and blocks new logins', async () => {
    const victim = await registerMobile();
    await request(http)
      .patch(`${API}/admin/users/${victim.user.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'LOCKED', reason: 'Nghi ngờ gian lận' })
      .expect(200);

    await request(http)
      .get(`${API}/auth/me`)
      .set('Authorization', `Bearer ${victim.accessToken}`)
      .expect(401);
    const login = await loginMobile(victim.user.email!);
    expect(login.status).toBe(403);
    expect(login.body.code).toBe('AUTH_ACCOUNT_LOCKED');
  });

  it('writes a domain event to the outbox in the same transaction as the registration', async () => {
    const { user } = await registerMobile();
    const event = await prisma.outboxEvent.findFirst({
      where: { aggregateId: user.id, type: 'identity.user_registered' },
    });
    expect(event).not.toBeNull();
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: user.id, action: 'auth.registered' },
    });
    expect(audit).not.toBeNull();
  });
});
