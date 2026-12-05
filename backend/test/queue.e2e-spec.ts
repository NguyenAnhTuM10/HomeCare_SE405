/**
 * Kiểm chứng hàng đợi job (HC-86, PR #38): chỉ worker xử lý job, retry, chống chạy trùng theo jobId,
 * payload sai fail ngay, và endpoint demo (401/403/202, health). Cần Redis (pnpm infra:up).
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { Injectable, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { AuthResponse } from '@homecare/shared';
import type { Job, Queue } from 'bullmq';
import Redis from 'ioredis';
import request from 'supertest';
import { z } from 'zod';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { CoreModule } from '../src/common/core.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import {
  defineJob,
  enqueue,
  getQueueToken,
  IdempotentProcessor,
  jobIdOf,
  QueueModule,
  WorkerHost,
} from '../src/infra/queue';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Per-process prefix from test-env.ts: tests never see (or delete) other data in Redis. */
const PREFIX = process.env.QUEUE_PREFIX as string;
const QUEUE = 'e2e';

const job = defineJob({
  queueName: QUEUE,
  name: 'e2e.work',
  schema: z.object({ n: z.number().int() }).strict(),
});

/** Behaviour is swapped per test: records every call and can fail on demand. */
@Injectable()
class TestProcessor extends IdempotentProcessor<typeof job.schema> {
  readonly queueName = QUEUE;
  readonly schema = job.schema;
  readonly calls: Array<{ n: number; attempt: number }> = [];
  behaviour: (n: number, attempt: number) => void = () => undefined;

  protected handle(data: z.output<typeof job.schema>, j: Job): Promise<void> {
    const attempt = j.attemptsMade + 1;
    this.calls.push({ n: data.n, attempt });
    this.behaviour(data.n, attempt);
    return Promise.resolve();
  }
}

async function waitFor(condition: () => boolean | Promise<boolean>, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await sleep(25);
  }
}

// Dựng một app Nest tối giản với role giả lập, để so sánh hành vi api và worker trong cùng test.
async function createApp(role: 'api' | 'worker'): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [CoreModule, QueueModule.registerQueue({ name: QUEUE })],
    providers: [TestProcessor],
  }).compile();
  // ConfigModule reads the environment when CoreModule is imported, so the role is faked here,
  // after the providers exist and before app.init() starts the worker host.
  const config = moduleRef.get(ConfigService);
  const get = config.get.bind(config) as (key: string, ...rest: unknown[]) => unknown;
  jest
    .spyOn(config, 'get')
    .mockImplementation(((key: string, ...rest: unknown[]) =>
      key === 'APP_ROLE' ? role : get(key, ...rest)) as never);
  const app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  return app;
}

describe('Job queue (e2e)', () => {
  const apps: INestApplication[] = [];
  let redis: Redis;

  beforeAll(() => {
    redis = new Redis(process.env.REDIS_URL as string);
  });

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((a) => a.close()));
    const keys = await redis.keys(`${PREFIX}:*`);
    if (keys.length > 0) await redis.del(keys);
  });

  afterAll(async () => {
    await redis.quit();
  });

  describe('worker role gate', () => {
    // Quan trọng nhất của PR: replica api không được xử lý job (job vẫn nằm trong hàng chờ).
    it('starts no BullMQ worker in the api role and leaves jobs waiting', async () => {
      const app = await createApp('api');
      apps.push(app);
      const queue = app.get<Queue>(getQueueToken(QUEUE));

      await enqueue(queue, job, { n: 1 }, { jobId: jobIdOf('e2e.work', 'api-role') });
      await sleep(300);

      expect(app.get(WorkerHost).workerCount).toBe(0);
      expect(app.get(TestProcessor).calls).toHaveLength(0);
      expect(await queue.getWaitingCount()).toBe(1);
    });

    it('runs one worker per processor in the worker role', async () => {
      const app = await createApp('worker');
      apps.push(app);
      const processor = app.get(TestProcessor);

      await enqueue(
        app.get<Queue>(getQueueToken(QUEUE)),
        job,
        { n: 2 },
        { jobId: jobIdOf('e2e.work', 'worker-role') },
      );

      await waitFor(() => processor.calls.length === 1);
      expect(app.get(WorkerHost).workerCount).toBe(1);
    });
  });

  describe('processor', () => {
    const retryOptions = (id: string) => ({
      jobId: jobIdOf('e2e.work', id),
      attempts: 3,
      backoff: { type: 'fixed' as const, delay: 50 },
    });

    // Lỗi tạm thời: ném lỗi -> BullMQ retry theo backoff -> lần 3 thành công (lần 1, 2, 3).
    it('retries a transient failure with backoff and then succeeds', async () => {
      const app = await createApp('worker');
      apps.push(app);
      const processor = app.get(TestProcessor);
      processor.behaviour = (_n, attempt) => {
        if (attempt < 3) throw new Error('temporary outage');
      };
      const queue = app.get<Queue>(getQueueToken(QUEUE));

      const id = await enqueue(queue, job, { n: 3 }, retryOptions('retry'));

      await waitFor(async () => (await queue.getJob(id))?.finishedOn !== undefined);
      expect(processor.calls.map((c) => c.attempt)).toEqual([1, 2, 3]);
      expect(await (await queue.getJob(id))?.getState()).toBe('completed');
    });

    // Idempotent theo jobId: enqueue hai lần cùng id chỉ chạy `handle` một lần.
    it('runs handle once when the same jobId is enqueued twice', async () => {
      const app = await createApp('worker');
      apps.push(app);
      const processor = app.get(TestProcessor);
      const queue = app.get<Queue>(getQueueToken(QUEUE));
      const options = { jobId: jobIdOf('e2e.work', 'dup') };

      const first = await enqueue(queue, job, { n: 4 }, options);
      const second = await enqueue(queue, job, { n: 4 }, options);
      await waitFor(() => processor.calls.length >= 1);
      await sleep(300);

      expect(second).toBe(first);
      expect(processor.calls).toHaveLength(1);
    });

    // Payload sai -> UnrecoverableError: failed ngay ở attempt 1, `handle` không bao giờ được gọi.
    it('fails a job with an invalid payload immediately, without retrying', async () => {
      const app = await createApp('worker');
      apps.push(app);
      const processor = app.get(TestProcessor);
      const queue = app.get<Queue>(getQueueToken(QUEUE));

      // Bypass the producer-side validation, as a buggy or older producer could
      const bad = await queue.add('e2e.work', { n: 'not-a-number' }, retryOptions('bad'));

      await waitFor(async () => (await bad.getState()) === 'failed');
      const failed = await queue.getJob(bad.id as string);
      expect(failed?.attemptsMade).toBe(1);
      expect(processor.calls).toHaveLength(0);
    });

    it('rejects an invalid payload at enqueue time', async () => {
      const app = await createApp('api');
      apps.push(app);
      const queue = app.get<Queue>(getQueueToken(QUEUE));

      await expect(
        enqueue(queue, job, { n: 'x' } as never, { jobId: jobIdOf('e2e.work', 'bad-enqueue') }),
      ).rejects.toThrow();
      await expect(
        enqueue(queue, job, { n: 1 }, { jobId: 'has:colon' } as never),
      ).rejects.toThrow();
    });

    // Một job lỗi không được làm sập worker; job sau vẫn được xử lý.
    it('survives a failing job and keeps processing the next ones', async () => {
      const app = await createApp('worker');
      apps.push(app);
      const processor = app.get(TestProcessor);
      processor.behaviour = (n) => {
        if (n === 5) throw new Error('boom');
      };
      const queue = app.get<Queue>(getQueueToken(QUEUE));

      const failing = await enqueue(
        queue,
        job,
        { n: 5 },
        { jobId: jobIdOf('e2e.work', 'boom'), attempts: 1 },
      );
      await enqueue(queue, job, { n: 6 }, { jobId: jobIdOf('e2e.work', 'after') });

      await waitFor(() => processor.calls.some((c) => c.n === 6));
      expect(await (await queue.getJob(failing))?.getState()).toBe('failed');
    });
  });
});

describe('Queue demo endpoint (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let adminToken: string;
  let customerToken: string;

  const login = async (email: string) => {
    const res = await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    return (res.body as AuthResponse).accessToken;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;

    const prisma = app.get(PrismaService);
    const hash = await app.get(PasswordService).hash(PASSWORD);
    const adminEmail = `queue-admin-${unique()}@homecare.test`;
    const customerEmail = `queue-customer-${unique()}@homecare.test`;
    await prisma.user.create({
      data: { email: adminEmail, fullName: 'Admin Test', role: 'ADMIN', passwordHash: hash },
    });
    await prisma.user.create({
      data: {
        email: customerEmail,
        fullName: 'Customer Test',
        role: 'CUSTOMER',
        passwordHash: hash,
      },
    });
    adminToken = await login(adminEmail);
    customerToken = await login(customerEmail);
  });

  afterAll(async () => {
    const redis = new Redis(process.env.REDIS_URL as string);
    const keys = await redis.keys(`${PREFIX}:*`);
    if (keys.length > 0) await redis.del(keys);
    await redis.quit();
    await app.close();
  });

  const body = () => ({ key: randomUUID(), message: 'hello' });

  // Ca bị từ chối: không token -> 401, token khách hàng (không phải ADMIN) -> 403.
  it('rejects anonymous callers (401) and non-admins (403)', async () => {
    await request(http).post(`${API}/admin/queue/demo-ping`).send(body()).expect(401);
    await request(http)
      .post(`${API}/admin/queue/demo-ping`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send(body())
      .expect(403);
  });

  // Gửi cùng key hai lần vẫn chỉ có đúng một job chờ trong queue.
  it('accepts a demo ping from an admin and enqueues one job per key', async () => {
    const payload = body();
    const send = () =>
      request(http)
        .post(`${API}/admin/queue/demo-ping`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(payload);

    const first = await send().expect(202);
    const second = await send().expect(202);

    expect(first.body).toEqual({ jobId: `demo.ping.${payload.key}` });
    expect(second.body).toEqual(first.body);
    const queue = app.get<Queue>(getQueueToken('demo'));
    expect(await queue.getWaitingCount()).toBe(1);
  });

  it('rejects unknown fields and bad keys', async () => {
    await request(http)
      .post(`${API}/admin/queue/demo-ping`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ key: 'ok', extra: true })
      .expect(400);
    await request(http)
      .post(`${API}/admin/queue/demo-ping`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ key: 'a:b' })
      .expect(400);
  });

  // /health/ready phải có chỉ báo `queue` (xem `HealthController.queue`).
  it('reports the queue connection in the readiness probe', async () => {
    const ready = await request(http).get('/health/ready').expect(200);
    expect(ready.body.info).toMatchObject({ queue: { status: 'up' } });
  });
});
