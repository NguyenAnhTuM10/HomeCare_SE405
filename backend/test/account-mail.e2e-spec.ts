import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse } from '@homecare/shared';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';

/**
 * HC-22: the account lifecycle emails must really leave the server. A new customer gets a welcome
 * message, and someone changing their password gets a notice — the only signal an owner has when a
 * hijacked session rotates the password. Both are best effort: a mail failure never fails the
 * request, so these must be read from the mailbox rather than inferred from the response.
 *
 * Requires Mailpit (pnpm infra:up, or the mailpit service container in CI).
 */
const API = '/api/v1';
const PASSWORD = 'Secret123';
const WELCOME = 'Chào mừng bạn đến với HomeCare';
const PASSWORD_CHANGED = 'Mật khẩu HomeCare của bạn vừa được thay đổi';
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

describe('Account email (e2e, Mailpit)', () => {
  let app: NestExpressApplication;
  let http: Server;

  const messagesTo = async (to: string): Promise<MailpitMessage[]> => {
    const res = await fetch(`${MAILPIT}/api/v1/messages?limit=100`);
    if (!res.ok) return [];
    const list = (await res.json()) as { messages?: MailpitMessage[] };
    return (list.messages ?? []).filter((m) => m.To?.some((t) => t.Address === to));
  };

  const waitForEmail = async (to: string, subject: string): Promise<MailpitMessage> => {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const found = (await messagesTo(to)).find((m) => m.Subject === subject);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`No "${subject}" email for ${to} reached Mailpit at ${MAILPIT} within 15s`);
  };

  const bodyOf = async (message: MailpitMessage): Promise<string> => {
    const detail = (await (await fetch(`${MAILPIT}/api/v1/message/${message.ID}`)).json()) as {
      Text?: string;
      HTML?: string;
    };
    return `${detail.Text ?? ''}\n${detail.HTML ?? ''}`;
  };

  const register = async (email: string, fullName: string): Promise<AuthResponse> => {
    const res = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName, email, password: PASSWORD })
      .expect(201);
    return res.body as AuthResponse;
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
  });

  afterAll(async () => {
    await app.close();
  });

  it('welcomes a new customer at the address they registered with', async () => {
    const email = `welcome-${unique()}@example.com`;
    const fullName = 'Nguyễn Văn Mừng';

    await register(email, fullName);

    const message = await waitForEmail(email, WELCOME);
    const body = await bodyOf(message);
    expect(body).toContain(email);
    expect(body).toContain(fullName);
  });

  it('notifies the owner when their password changes, and stays quiet on a failed attempt', async () => {
    const email = `changed-${unique()}@example.com`;
    const { accessToken } = await register(email, 'Trần Thị Đổi');

    const wrong = await request(http)
      .post(`${API}/auth/change-password`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: 'WrongPass1', newPassword: 'BrandNew123' })
      .expect(400);
    expect(wrong.body.code).toBe('AUTH_CURRENT_PASSWORD_INVALID');

    // A rejected attempt must not mail the owner.
    expect((await messagesTo(email)).some((m) => m.Subject === PASSWORD_CHANGED)).toBe(false);

    await request(http)
      .post(`${API}/auth/change-password`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: 'BrandNew123' })
      .expect(204);

    const body = await bodyOf(await waitForEmail(email, PASSWORD_CHANGED));
    expect(body).toContain(email);
    expect(body).not.toContain('BrandNew123');
    expect(body).not.toContain(PASSWORD);
  });
});
