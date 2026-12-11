import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse } from '@homecare/shared';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * HC-22: the reset link must actually arrive by email (Mailpit in local dev and CI), not just be
 * stored in the database. This suite drives the real HTTP API and reads the mailbox over Mailpit's
 * API, so a broken SMTP wiring or an HTML/text template regression fails CI.
 *
 * Requires Mailpit (pnpm infra:up, or the mailpit service container in CI).
 */
const API = '/api/v1';
const PASSWORD = 'Secret123';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';
// Point the app at Mailpit before the module (and its AppConfig) is created.
process.env.SMTP_HOST ||= '127.0.0.1';
process.env.SMTP_PORT ||= '1025';

const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

interface MailpitMessage {
  ID: string;
  Subject: string;
  To?: Array<{ Address: string }>;
}

describe('Password reset by email (e2e, Mailpit)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;

  const registerMobile = async (email: string) => {
    const res = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName: 'Người Dùng Mail', email, password: PASSWORD })
      .expect(201);
    return res.body as AuthResponse;
  };

  const waitForEmail = async (to: string, subject: string): Promise<MailpitMessage> => {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const res = await fetch(`${MAILPIT}/api/v1/messages?limit=100`);
      if (res.ok) {
        const list = (await res.json()) as { messages?: MailpitMessage[] };
        const found = list.messages?.find(
          (m) => m.Subject === subject && m.To?.some((t) => t.Address === to),
        );
        if (found) return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`No "${subject}" email for ${to} reached Mailpit at ${MAILPIT} within 15s`);
  };

  const resetTokenFrom = async (message: MailpitMessage): Promise<string> => {
    const detail = (await (await fetch(`${MAILPIT}/api/v1/message/${message.ID}`)).json()) as {
      Text?: string;
      HTML?: string;
    };
    const match = `${detail.Text ?? ''}\n${detail.HTML ?? ''}`.match(
      /reset-password\?token=([A-Za-z0-9_-]+)/,
    );
    if (!match) throw new Error(`Reset link missing from email "${message.Subject}"`);
    return decodeURIComponent(match[1]);
  };

  beforeAll(async () => {
    const alive = await fetch(`${MAILPIT}/api/v1/messages?limit=1`).catch(() => null);
    if (!alive?.ok) {
      throw new Error(`Mailpit is not reachable at ${MAILPIT} — run "pnpm infra:up" first`);
    }

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('emails the link, resets the password and kills every old session', async () => {
    const email = `mail-${unique()}@example.com`;
    const deviceA = await registerMobile(email);
    const login = await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    const deviceB = login.body as AuthResponse;

    await request(http).post(`${API}/auth/forgot-password`).send({ email }).expect(202);

    const message = await waitForEmail(email, 'Đặt lại mật khẩu HomeCare');
    const token = await resetTokenFrom(message);

    await request(http)
      .post(`${API}/auth/reset-password`)
      .send({ token, newPassword: 'BrandNew123' })
      .expect(204);

    // Both devices that were signed in before the reset are out.
    for (const session of [deviceA, deviceB]) {
      await request(http)
        .get(`${API}/auth/me`)
        .set('Authorization', `Bearer ${session.accessToken}`)
        .expect(401);
    }
    await request(http)
      .post(`${API}/auth/refresh`)
      .set('x-client-type', 'mobile')
      .send({ refreshToken: deviceA.refreshToken })
      .expect(401);

    // The revocation is durable in Postgres, not only a Redis marker.
    const sessions = await prisma.session.findMany({ where: { userId: deviceA.user.id } });
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    expect(sessions.every((s) => s.revokedAt !== null)).toBe(true);
    expect(sessions.every((s) => s.revokeReason === 'password_reset')).toBe(true);

    // Single-use link, and the new password is the only one that works.
    const replay = await request(http)
      .post(`${API}/auth/reset-password`)
      .send({ token, newPassword: 'Another123' })
      .expect(400);
    expect(replay.body.code).toBe('AUTH_RESET_TOKEN_INVALID');

    await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: email, password: PASSWORD })
      .expect(401);
    await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: email, password: 'BrandNew123' })
      .expect(200);
  });

  it('sends a new link that replaces the previous one', async () => {
    const email = `mail2-${unique()}@example.com`;
    await registerMobile(email);

    await request(http).post(`${API}/auth/forgot-password`).send({ email }).expect(202);
    const first = await waitForEmail(email, 'Đặt lại mật khẩu HomeCare');
    const firstToken = await resetTokenFrom(first);

    // A second request invalidates the first link, so a leaked older email is worthless.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await request(http).post(`${API}/auth/forgot-password`).send({ email }).expect(202);

    const rejected = await request(http)
      .post(`${API}/auth/reset-password`)
      .send({ token: firstToken, newPassword: 'BrandNew123' })
      .expect(400);
    expect(rejected.body.code).toBe('AUTH_RESET_TOKEN_INVALID');
  });
});
