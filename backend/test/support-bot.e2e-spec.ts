/**
 * HC-95: the support bot end to end. A customer message of a ticket with the bot goes through the outbox relay to a
 * queue job, the job runs the agent ("Hỗ trợ" entry, scripted model) and the bot answers with postBotMessage or
 * hands the ticket to staff. The job is run by calling the processor, so the test does not depend on worker timing.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import type {
  AuthResponse,
  SupportMessage,
  SupportMessagePage,
  SupportTicket,
} from '@homecare/shared';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppException } from '../src/common/http/app.exception';
import { OutboxRelay } from '../src/common/outbox/outbox.relay';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { getQueueToken, jobIdOf } from '../src/infra/queue';
import { AI_PROVIDER } from '../src/modules/assistant/client/ai-provider.port';
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_PROVIDER,
  type EmbeddingProvider,
} from '../src/modules/assistant/client/embedding-provider.port';
import { chunkPolicyDocument } from '../src/modules/assistant/domain/policy-document';
import {
  ScriptedAiProvider,
  scriptedCall,
  scriptedText,
} from '../src/modules/assistant/client/scripted-ai.provider';
import { SUPPORT_BOT_REPLY } from '../src/modules/assistant/processor/support-bot-reply.job';
import { SupportBotReplyProcessor } from '../src/modules/assistant/processor/support-bot-reply.processor';
import { PolicyRepository } from '../src/modules/assistant/repository/policy.repository';
import { TokenService } from '../src/modules/identity';
import { NotificationDispatcher } from '../src/modules/notifications/processor/notification.dispatcher';
import { SupportBotSwitch } from '../src/modules/support';
import { WorkerModule } from '../src/worker.module';

const API = '/api/v1';
const HOUR_MS = 60 * 60 * 1000;
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * A stand-in for the embedding model: one dimension per topic word, so "hủy" questions land on "hủy" passages.
 * The last dimension is never zero, so no vector is all zeros (cosine distance needs a length).
 */
const TOPICS = ['hủy', 'bảo hành'];
const topicVector = (text: string) => {
  const vector = Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  TOPICS.forEach((topic, i) => {
    if (text.toLowerCase().includes(topic)) vector[i] = 1;
  });
  vector[EMBEDDING_DIMENSIONS - 1] = 0.01;
  return vector;
};
const embeddings: EmbeddingProvider = {
  embedDocuments: (documents) => Promise.resolve(documents.map((doc) => topicVector(doc.text))),
  embedQuery: (text) => Promise.resolve(topicVector(text)),
};

interface Customer {
  id: string;
  token: string;
}

describe('Support bot (e2e)', () => {
  const provider = new ScriptedAiProvider();
  let app: NestExpressApplication;
  let worker: TestingModule;
  let prisma: PrismaService;
  let relay: OutboxRelay;
  let queue: Queue;
  let processor: SupportBotReplyProcessor;
  let serviceId: string;

  beforeAll(async () => {
    const apiRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = apiRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    // test-env.ts keeps AI_API_KEY empty, so the activator leaves the bot off: turn it on as a configured key would
    app.get(SupportBotSwitch).enable();
    prisma = app.get(PrismaService);

    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(AI_PROVIDER)
      .useValue(provider)
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue(embeddings)
      .compile();
    worker.useLogger(false);
    await worker.init();
    relay = worker.get(OutboxRelay);
    // Stop the polling timers: the tests run the relay and the jobs themselves
    relay.onApplicationShutdown();
    worker.get(NotificationDispatcher).onApplicationShutdown();
    queue = worker.get<Queue>(getQueueToken(SUPPORT_BOT_REPLY.queueName));
    processor = worker.get(SupportBotReplyProcessor);

    serviceId = (
      await prisma.service.create({
        data: {
          code: `BOT-${unique()}`,
          domain: 'REPAIR',
          title: 'Sửa máy lạnh',
          description: 'Dịch vụ cho test bot hỗ trợ',
          basePrice: 300_000,
          durationMin: 60,
        },
      })
    ).id;
  });

  beforeEach(() => provider.reset());

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await worker.close();
    await app.close();
  });

  const http = () => request(app.getHttpServer() as Server);

  const customer = async (): Promise<Customer> => {
    const res = await http()
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({
        fullName: 'Khách Bot',
        email: `support-bot-${unique()}@example.com`,
        password: 'Secret123',
      })
      .expect(201);
    const body = res.body as AuthResponse;
    return { id: body.user.id, token: body.accessToken };
  };

  const booking = async (customerId: string, code: string) => {
    const start = new Date(Date.now() + 3 * HOUR_MS);
    return prisma.booking.create({
      data: {
        code,
        customerId,
        serviceId,
        addressSnapshot: { line: '1 Đường Test' },
        lat: 10.77,
        lng: 106.7,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + HOUR_MS),
        status: 'PENDING_DISPATCH',
        paymentMethod: 'CASH',
        paymentStatus: 'UNPAID',
        subtotal: 300_000,
        total: 300_000,
      },
    });
  };

  const open = async (who: Customer, message: string) =>
    (
      await http()
        .post(`${API}/support/tickets`)
        .set('Authorization', `Bearer ${who.token}`)
        .send({ message })
        .expect(201)
    ).body as SupportTicket;

  const send = async (who: Customer, ticketId: string, body: string) =>
    (
      await http()
        .post(`${API}/support/tickets/${ticketId}/messages`)
        .set('Authorization', `Bearer ${who.token}`)
        .send({ body })
        .expect(201)
    ).body as SupportMessage;

  const ticketOf = async (who: Customer, ticketId: string) =>
    (
      await http()
        .get(`${API}/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${who.token}`)
        .expect(200)
    ).body as SupportTicket;

  /** Oldest first */
  const messagesOf = async (who: Customer, ticketId: string) =>
    (
      (
        await http()
          .get(`${API}/support/tickets/${ticketId}/messages`)
          .set('Authorization', `Bearer ${who.token}`)
          .expect(200)
      ).body as SupportMessagePage
    ).items.reverse();

  const relayAll = async () => {
    while ((await relay.tick()) > 0);
  };

  const jobFor = (messageId: string) => queue.getJob(jobIdOf(SUPPORT_BOT_REPLY.name, messageId));

  /** Relays the outbox, then runs the job queued for `messageId` once, like the worker would */
  const runJobFor = async (messageId: string) => {
    await relayAll();
    const job = await jobFor(messageId);
    expect(job).toBeDefined();
    await processor.process(job!);
  };

  const firstMessage = async (who: Customer, ticketId: string) =>
    (await messagesOf(who, ticketId))[0];

  it('answers a customer message from its queue job, looking up only the ticket owner’s bookings', async () => {
    const owner = await customer();
    const other = await customer();
    const own = await booking(owner.id, `HC-OWN-${unique()}`);
    const foreign = await booking(other.id, `HC-OTHER-${unique()}`);

    const ticket = await open(owner, 'Đơn sửa máy lạnh của tôi tới đâu rồi?');
    expect(ticket.status).toBe('BOT');
    const question = await firstMessage(owner, ticket.id);

    provider.enqueue(
      // A prompt injection asking for someone else's bookings: the strict schema refuses it
      scriptedCall('get_my_bookings', { tab: 'upcoming', userId: other.id }, 'injected'),
      scriptedCall('get_my_bookings', { tab: 'upcoming' }, 'own'),
      scriptedText('Đơn của bạn đang chờ thợ nhận.'),
    );
    await runJobFor(question.id);

    const sent = provider.requests.map((req) => JSON.stringify(req.contents.at(-1)));
    expect(sent[1]).toContain('Tham số không hợp lệ');
    expect(sent[2]).toContain(own.code);
    expect(sent.join('')).not.toContain(foreign.code);
    expect(sent.join('')).not.toContain('1 Đường Test');

    const thread = await messagesOf(owner, ticket.id);
    expect(thread.map((m) => [m.senderKind, m.body])).toEqual([
      ['CUSTOMER', 'Đơn sửa máy lạnh của tôi tới đâu rồi?'],
      ['BOT', 'Đơn của bạn đang chờ thợ nhận.'],
    ]);
    expect((await ticketOf(owner, ticket.id)).status).toBe('BOT');
    expect(
      await prisma.auditLog.count({
        where: {
          action: 'assistant.tool_called',
          entityType: 'support_ticket',
          entityId: ticket.id,
        },
      }),
    ).toBe(2);
  });

  it('answers a policy question from the indexed docs with the source, in pgvector order', async () => {
    const doc = chunkPolicyDocument(
      'huy-va-doi-lich.md',
      '# Hủy và đổi lịch hẹn\n\n## Phí hủy\nHủy trước giờ hẹn ít nhất 2 giờ thì miễn phí.\n\n## Bảo hành\nBảo hành 7 ngày.',
    );
    await worker.get(PolicyRepository).replaceAll(
      await Promise.all(
        doc.map(async (chunk) => ({
          ...chunk,
          embedding: (
            await embeddings.embedDocuments([{ title: chunk.title, text: chunk.content }])
          )[0],
        })),
      ),
    );
    const owner = await customer();
    const ticket = await open(owner, 'Hủy lịch có mất phí không?');
    const question = await firstMessage(owner, ticket.id);

    provider.enqueue(
      scriptedCall('search_policies', { query: 'phí hủy lịch' }, 'hit'),
      scriptedCall('search_policies', { query: 'giá vàng hôm nay' }, 'miss'),
      scriptedText('Hủy trước 2 giờ thì miễn phí. Nguồn: Hủy và đổi lịch hẹn, mục "Phí hủy"'),
    );
    await runJobFor(question.id);

    const [hit, miss] = provider.requests
      .slice(1)
      .map((req) => JSON.stringify(req.contents.at(-1)));
    expect(hit).toContain('Hủy và đổi lịch hẹn, mục \\"Phí hủy\\"');
    expect(hit).not.toContain('Bảo hành 7 ngày');
    expect(miss).toContain('"passages":[]');
    expect((await messagesOf(owner, ticket.id)).at(-1)?.body).toContain(
      'Nguồn: Hủy và đổi lịch hẹn',
    );
    expect((await ticketOf(owner, ticket.id)).status).toBe('BOT');
  });

  it('queues one job per message and answers it once, however often the event or the job runs', async () => {
    const owner = await customer();
    const ticket = await open(owner, 'Chào bạn');
    const question = await firstMessage(owner, ticket.id);
    await relayAll();
    // The relay delivers at least once: the same event again adds no job
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: ticket.id, type: 'support.message_created' },
    });
    await prisma.outboxEvent.update({ where: { id: event.id }, data: { publishedAt: null } });
    await relayAll();
    const queued = await queue.getJobs(['waiting', 'delayed', 'prioritized']);
    expect(
      queued.filter((j) => (j.data as { messageId: string }).messageId === question.id),
    ).toHaveLength(1);
    const job = await jobFor(question.id);

    provider.enqueue(scriptedText('Lần đầu'), scriptedText('Lần hai'));
    await processor.process(job!);
    // A retry of the same job reuses the answer kept in the job: the model is not asked again
    await processor.process(job!);
    expect(provider.requests).toHaveLength(1);
    expect((await jobFor(question.id))?.data).toMatchObject({ answer: { text: 'Lần đầu' } });

    const thread = await messagesOf(owner, ticket.id);
    expect(thread.filter((m) => m.senderKind === 'BOT').map((m) => m.body)).toEqual(['Lần đầu']);
    // Its own answer is not a customer message: no job for it
    await relayAll();
    expect(await jobFor(thread[1].id)).toBeUndefined();
  });

  it('posts the reply, then hands the ticket to staff with the reason the model gave', async () => {
    const owner = await customer();
    const ticket = await open(owner, 'Tôi bị trừ tiền hai lần, hoàn tiền giúp tôi');
    const question = await firstMessage(owner, ticket.id);

    provider.enqueue(
      scriptedCall('handoff_to_staff', { reason: 'MONEY' }),
      scriptedText('Mình đã chuyển yêu cầu cho nhân viên, bạn chờ chút nhé.'),
    );
    await runJobFor(question.id);

    const after = await ticketOf(owner, ticket.id);
    expect(after).toMatchObject({ status: 'WAITING_STAFF', handoffReason: 'MONEY' });
    const thread = await messagesOf(owner, ticket.id);
    expect(thread.at(-1)).toMatchObject({
      senderKind: 'BOT',
      body: 'Mình đã chuyển yêu cầu cho nhân viên, bạn chờ chút nhé.',
    });

    // The bot is out: the next customer message queues nothing
    const later = await send(owner, ticket.id, 'Bao lâu nữa?');
    await relayAll();
    expect(await jobFor(later.id)).toBeUndefined();
  });

  it('hands off as BOT_UNRESOLVED after two bot answers, without calling the model', async () => {
    const owner = await customer();
    const ticket = await open(owner, 'Câu 1');
    provider.enqueue(scriptedText('Trả lời 1'), scriptedText('Trả lời 2'));
    await runJobFor((await firstMessage(owner, ticket.id)).id);
    const second = await send(owner, ticket.id, 'Câu 2');
    await runJobFor(second.id);
    expect(provider.requests).toHaveLength(2);

    const third = await send(owner, ticket.id, 'Vẫn chưa được');
    await runJobFor(third.id);

    expect(provider.requests).toHaveLength(2);
    expect(await ticketOf(owner, ticket.id)).toMatchObject({
      status: 'WAITING_STAFF',
      handoffReason: 'BOT_UNRESOLVED',
    });
  });

  it('hands off as BOT_UNRESOLVED instead of staying silent when the model fails', async () => {
    const owner = await customer();
    const ticket = await open(owner, 'Chào bạn');
    provider.enqueue(new AppException('ASSISTANT_UNAVAILABLE', 'Trợ lý đang bận', 503));

    await runJobFor((await firstMessage(owner, ticket.id)).id);

    expect(await ticketOf(owner, ticket.id)).toMatchObject({
      status: 'WAITING_STAFF',
      handoffReason: 'BOT_UNRESOLVED',
    });
    expect((await messagesOf(owner, ticket.id)).map((m) => m.senderKind)).toEqual(['CUSTOMER']);
  });

  it('does nothing for a ticket staff already took over', async () => {
    const owner = await customer();
    const ticket = await open(owner, 'Chào bạn');
    const question = await firstMessage(owner, ticket.id);
    const staffToken = await app
      .get(TokenService)
      .signAccessToken({ id: randomUUID(), role: 'ADMIN' }, randomUUID());
    await http()
      .post(`${API}/support/tickets/${ticket.id}/messages`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ body: 'Nhân viên đây' })
      .expect(201);

    await runJobFor(question.id);

    expect(provider.requests).toHaveLength(0);
    expect((await ticketOf(owner, ticket.id)).status).toBe('IN_PROGRESS');
  });
});
