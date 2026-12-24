/** E2E đơn KTV theo spec §3: quyền, cạnh tranh, dữ liệu và đặt mật khẩu lần đầu. */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse, TechnicianApplication } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { MailService, type OutgoingMail } from '../src/infra/mail';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PUBLIC = `${API}/technician-applications`;
const ADMIN = `${API}/admin/technician-applications`;
const PASSWORD = 'Secret123';
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const payload = () => ({
  fullName: 'Thợ Kiểm Thử',
  email: `app-${randomUUID()}@homecare.test`,
  phone: `09${Math.floor(10_000_000 + Math.random() * 90_000_000)}`,
  skills: ['REPAIR' as const],
  serviceAreas: ['Quận 7'],
  experienceYears: 3,
});

describe('Technician applications (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let admin: string;
  let secondAdmin: string;
  let customer: string;
  let technician: string;
  let customerEmail: string;
  const throttleDisabled = process.env.THROTTLE_DISABLED;
  const mail = { send: jest.fn<Promise<void>, [OutgoingMail]>().mockResolvedValue(undefined) };

  beforeAll(async () => {
    // Bộ e2e mặc định tắt rate limit; bộ này kiểm chính sách theo IP.
    process.env.THROTTLE_DISABLED = 'false';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue(mail)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    const passwordHash = await app.get(PasswordService).hash(PASSWORD);

    const account = async (role: 'ADMIN' | 'CUSTOMER' | 'TECHNICIAN') => {
      const email = `role-${randomUUID()}@homecare.test`;
      const technicianCode = role === 'TECHNICIAN' ? `TEST-${randomUUID().toUpperCase()}` : null;
      await prisma.user.create({
        data: { fullName: 'Tài khoản kiểm thử', role, email, passwordHash, technicianCode },
      });
      const res = await request(http)
        .post(`${API}/auth/login`)
        .set('x-client-type', 'mobile')
        .send({ identifier: technicianCode ?? email, password: PASSWORD })
        .expect(200);
      return { email, token: (res.body as AuthResponse).accessToken };
    };

    admin = (await account('ADMIN')).token;
    secondAdmin = (await account('ADMIN')).token;
    ({ token: customer, email: customerEmail } = await account('CUSTOMER'));
    technician = (await account('TECHNICIAN')).token;
  });

  afterAll(async () => {
    await app?.close();
    if (throttleDisabled === undefined) delete process.env.THROTTLE_DISABLED;
    else process.env.THROTTLE_DISABLED = throttleDisabled;
  });

  const submit = (body: object, ip = '192.0.2.31') =>
    request(http).post(PUBLIC).set('X-Forwarded-For', ip).send(body);

  it('responds identically to new, duplicate pending and occupied identifiers; limits by IP', async () => {
    const input = payload();
    const newResponse = await submit(input).expect(202);
    expect(newResponse.body).toEqual({ received: true });
    const duplicates = [
      { ...payload(), email: input.email.toUpperCase() },
      { ...payload(), phone: input.phone },
      { ...payload(), email: customerEmail },
    ];
    for (const duplicate of duplicates) {
      expect((await submit(duplicate).expect(newResponse.status)).body).toEqual(newResponse.body);
    }
    expect(
      await prisma.technicianApplication.count({
        where: {
          OR: [
            { email: { in: [input.email, customerEmail, duplicates[1].email] } },
            { phone: { in: [input.phone, duplicates[0].phone, duplicates[2].phone] } },
          ],
        },
      }),
    ).toBe(1);
    await submit({ ...payload(), password: PASSWORD }).expect(400);
    await submit(payload()).expect(429);
    await submit(payload(), '192.0.2.32').expect(202, { received: true });
  });

  it('requires admin for listing, approval and rejection', async () => {
    const { id } = await prisma.technicianApplication.create({ data: payload() });
    await request(http).get(ADMIN).expect(401);
    for (const token of [customer, technician]) {
      await request(http).get(ADMIN).set(auth(token)).expect(403);
      await request(http).post(`${ADMIN}/${id}/approve`).set(auth(token)).expect(403);
      await request(http)
        .post(`${ADMIN}/${id}/reject`)
        .set(auth(token))
        .send({ reason: 'Thiếu kinh nghiệm' })
        .expect(403);
    }
  });

  it('allows one of two approvers to create one account and set its password via email', async () => {
    const input = payload();
    const { id } = await prisma.technicianApplication.create({ data: input });
    const results = await Promise.all(
      [admin, secondAdmin].map((token) =>
        request(http).post(`${ADMIN}/${id}/approve`).set(auth(token)),
      ),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    const application = results.find(({ status }) => status === 200)?.body as TechnicianApplication;
    expect(application).toMatchObject({
      id,
      status: 'APPROVED',
      technicianCode: expect.stringMatching(/^TECH-\d+$/),
    });
    expect(results.find(({ status }) => status === 409)?.body).toMatchObject({
      code: 'TECHNICIAN_APPLICATION_DECIDED',
    });
    expect(await prisma.user.count({ where: { email: input.email, role: 'TECHNICIAN' } })).toBe(1);
    const event = await prisma.outboxEvent.findMany({
      where: { aggregateId: id, type: 'technician.application_decided' },
    });
    expect(event.map(({ payload }) => payload)).toEqual([{ applicationId: id }]);

    await request(http)
      .post(`${API}/auth/forgot-password`)
      .send({ email: input.email })
      .expect(202);
    const resetMail = mail.send.mock.calls
      .map(([message]) => message)
      .find(({ to, subject }) => to === input.email && subject === 'Đặt lại mật khẩu HomeCare');
    const link = resetMail?.text.split('\n').find((line) => line.includes('?token='));
    expect(link).toBeDefined();
    const token = new URL(link!).searchParams.get('token');
    await request(http)
      .post(`${API}/auth/reset-password`)
      .send({ token, newPassword: PASSWORD })
      .expect(204);
    await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: application.technicianCode, password: PASSWORD })
      .expect(200);
  });

  it('lets only one concurrent approval or rejection win', async () => {
    const input = payload();
    const { id } = await prisma.technicianApplication.create({ data: input });
    const responses = await Promise.all([
      request(http).post(`${ADMIN}/${id}/approve`).set(auth(admin)),
      request(http)
        .post(`${ADMIN}/${id}/reject`)
        .set(auth(secondAdmin))
        .send({ reason: 'Thiếu kinh nghiệm' }),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(responses.find(({ status }) => status === 409)?.body).toMatchObject({
      code: 'TECHNICIAN_APPLICATION_DECIDED',
    });
    const application = await prisma.technicianApplication.findUniqueOrThrow({ where: { id } });
    expect(await prisma.user.count({ where: { email: input.email } })).toBe(
      application.status === 'APPROVED' ? 1 : 0,
    );
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: id, type: 'technician.application_decided' },
      }),
    ).toBe(1);
  });

  it('requires a rejection reason and permits reapplication', async () => {
    const input = payload();
    const { id } = await prisma.technicianApplication.create({ data: input });
    await request(http)
      .post(`${ADMIN}/${id}/reject`)
      .set(auth(admin))
      .send({ reason: '  ' })
      .expect(400);
    await request(http)
      .post(`${ADMIN}/${id}/reject`)
      .set(auth(admin))
      .send({ reason: 'Thiếu kinh nghiệm' })
      .expect(200);
    await submit(input, '192.0.2.33').expect(202, { received: true });
    expect(
      await prisma.technicianApplication.count({
        where: { email: input.email, status: 'PENDING' },
      }),
    ).toBe(1);
    const res = await request(http)
      .get(ADMIN)
      .query({ status: 'REJECTED' })
      .set(auth(admin))
      .expect(200);
    expect(res.body).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ id, status: 'REJECTED' })]),
    });
  });

  it('keeps an application pending when its identifier is already taken', async () => {
    const { id } = await prisma.technicianApplication.create({
      data: { ...payload(), email: customerEmail },
    });
    const res = await request(http).post(`${ADMIN}/${id}/approve`).set(auth(admin)).expect(409);
    expect(res.body).toMatchObject({ code: 'TECHNICIAN_IDENTIFIER_TAKEN' });
    expect(await prisma.technicianApplication.findUnique({ where: { id } })).toMatchObject({
      status: 'PENDING',
      decidedAt: null,
      technicianId: null,
    });
    await request(http).post(`${ADMIN}/${randomUUID()}/approve`).set(auth(admin)).expect(404);
  });
});
