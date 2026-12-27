/**
 * E2E HC-124: đánh giá thấp hoặc nghiệm thu không đạt tự mở ticket hỗ trợ. Luật: docs/specs/support.md mục 3.1.
 * Đánh giá gửi qua API thật; sự kiện outbox được giao thủ công cho WorkerModule thật (như support-disputes.e2e-spec)
 * để kiểm cả việc nạp listener.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { BookingReview, SupportTicket, SupportTicketPage, UserRole } from '@homecare/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AuditService } from '../src/common/audit/audit.service';
import { OutboxRelay } from '../src/common/outbox/outbox.relay';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { WorkerHost } from '../src/infra/queue';
import { TokenService } from '../src/modules/identity';
import { NotificationDispatcher } from '../src/modules/notifications/processor/notification.dispatcher';
import { WorkerModule } from '../src/worker.module';

const API = '/api/v1';
const HOUR_MS = 3_600_000;
const passed = { scope: true, result: true, cleanup: true };
const details = (checklist: typeof passed): BookingReview['details'] => ({
  checklist,
  punctuality: 5,
  quality: 5,
  attitude: 5,
});

interface Actor {
  id: string;
  token: string;
}

describe('Tickets from reviews (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let worker: TestingModule;
  let serviceId: string;
  let customer: Actor;
  let technician: Actor;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(WorkerHost)
      .useValue({})
      .compile();
    worker.useLogger(false);
    await worker.init();
    // Tắt các bộ hẹn giờ: test tự giao sự kiện
    worker.get(OutboxRelay).onApplicationShutdown();
    worker.get(NotificationDispatcher).onApplicationShutdown();

    const service = await prisma.service.create({
      data: {
        code: `HC124-${randomUUID()}`,
        domain: 'CLEANING',
        title: 'Dọn nhà',
        description: 'Dịch vụ cho e2e HC-124',
        basePrice: 200_000,
        durationMin: 60,
      },
    });
    serviceId = service.id;
    customer = await actor('CUSTOMER');
    technician = await actor('TECHNICIAN');
  });

  afterAll(async () => {
    await worker?.close();
    await app?.close();
  });

  const actor = async (role: UserRole): Promise<Actor> => {
    const user = await prisma.user.create({
      data: {
        email: `hc124-${randomUUID()}@example.com`,
        fullName: 'Người dùng kiểm thử đánh giá',
        passwordHash: 'not-used',
        role,
        ...(role === 'TECHNICIAN'
          ? { technicianProfile: { create: { skills: ['CLEANING'] } } }
          : {}),
      },
    });
    return {
      id: user.id,
      token: await app.get(TokenService).signAccessToken({ id: user.id, role }, randomUUID()),
    };
  };

  const as = (who: Actor) => ({
    get: (path: string) =>
      request(app.getHttpServer() as Server)
        .get(`${API}${path}`)
        .set('Authorization', `Bearer ${who.token}`),
    post: (path: string, body?: object) =>
      request(app.getHttpServer() as Server)
        .post(`${API}${path}`)
        .set('Authorization', `Bearer ${who.token}`)
        .set('Idempotency-Key', randomUUID())
        .send(body),
  });

  /** Lịch đã hoàn tất và thanh toán: đủ điều kiện đánh giá */
  const completedBooking = () =>
    prisma.booking.create({
      data: {
        code: `HC124-${randomUUID()}`,
        customerId: customer.id,
        technicianId: technician.id,
        serviceId,
        addressSnapshot: {},
        lat: 10.78,
        lng: 106.7,
        scheduledStart: new Date(Date.now() - 3 * HOUR_MS),
        scheduledEnd: new Date(Date.now() - 2 * HOUR_MS),
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        subtotal: 200_000,
        total: 200_000,
      },
    });

  const submit = async (review: BookingReview) => {
    const booking = await completedBooking();
    await as(customer).post(`/bookings/${booking.id}/review`, review).expect(201);
    return booking;
  };

  /** Giao sự kiện đánh giá đã commit cho worker, như OutboxRelay làm */
  const deliver = async (bookingId: string) => {
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: bookingId, type: 'booking.review_submitted' },
    });
    await worker.get(EventEmitter2).emitAsync(event.type, event.payload, { eventId: event.id });
  };

  const ticketsOf = (bookingId: string) =>
    prisma.supportTicket.findMany({
      where: { bookingId },
      include: { messages: true, history: true },
    });

  /** Mọi thứ được ghi cho các ticket của lịch */
  const recordsOf = async (bookingId: string) => {
    const tickets = await ticketsOf(bookingId);
    const ids = tickets.map((ticket) => ticket.id);
    return {
      tickets,
      audit: await prisma.auditLog.findMany({ where: { entityId: { in: ids } } }),
      outbox: await prisma.outboxEvent.findMany({
        where: { aggregateId: { in: ids } },
        orderBy: { createdAt: 'asc' },
      }),
    };
  };

  // AC1. Mọi mục đều đạt để chỉ còn số sao làm mở ticket.
  it('opens exactly one ticket in the staff queue for a 2-star review', async () => {
    const booking = await submit({ stars: 2, details: details(passed), comment: 'Còn bụi ở bếp' });
    expect(await ticketsOf(booking.id)).toEqual([]);

    await deliver(booking.id);

    const { tickets, audit, outbox } = await recordsOf(booking.id);
    expect(tickets).toMatchObject([
      {
        customerId: customer.id,
        status: 'WAITING_STAFF',
        handoffReason: null,
        assigneeId: null,
        messages: [
          {
            senderKind: 'SYSTEM',
            senderId: null,
            body: [
              `Bạn đã đánh giá 2 sao cho lịch ${booking.code}.`,
              'Nhận xét của bạn: "Còn bụi ở bếp"',
              'Nhân viên HomeCare sẽ xem và phản hồi tại đây.',
            ].join('\n'),
          },
        ],
        history: [{ fromStatus: null, toStatus: 'WAITING_STAFF', actorKind: 'SYSTEM' }],
      },
    ]);
    expect(audit.map((row) => row.action)).toEqual(['support.ticket_opened']);
    expect(outbox.map((event) => event.type)).toEqual([
      'support.ticket_status_changed',
      'support.message_created',
    ]);

    const [{ id }] = tickets;
    const admin = await actor('ADMIN');
    const queue = await as(admin).get('/support/tickets?status=WAITING_STAFF').expect(200);
    expect((queue.body as SupportTicketPage).items.map((ticket) => ticket.id)).toContain(id);
    const own = (await as(customer).get(`/support/tickets/${id}`).expect(200))
      .body as SupportTicket;
    expect(own).toMatchObject({ bookingId: booking.id, status: 'WAITING_STAFF' });
    expect(own).not.toHaveProperty('sourceReviewBookingId');
  });

  it('opens a ticket for a failed checklist item even with 5 stars', async () => {
    const booking = await submit({ stars: 5, details: details({ ...passed, cleanup: false }) });

    await deliver(booking.id);

    const [ticket, ...others] = await ticketsOf(booking.id);
    expect(others).toEqual([]);
    expect(ticket.messages.map((message) => message.body)).toEqual([
      [
        `Bạn đã đánh giá 5 sao cho lịch ${booking.code}.`,
        'Không đạt: "Thợ đã dọn sạch khu vực làm việc"',
        'Nhân viên HomeCare sẽ xem và phản hồi tại đây.',
      ].join('\n'),
    ]);
  });

  it('opens nothing for 3 stars with every item passed', async () => {
    const booking = await submit({ stars: 3, details: details(passed) });

    await deliver(booking.id);

    expect(await ticketsOf(booking.id)).toEqual([]);
  });

  it('opens its own ticket when the customer already has one open for the booking', async () => {
    const booking = await submit({ stars: 1 });
    const opened = await as(customer)
      .post('/support/tickets', { bookingId: booking.id, message: 'Tôi cần hỗ trợ' })
      .expect(201);

    await deliver(booking.id);

    const tickets = await ticketsOf(booking.id);
    expect(tickets).toHaveLength(2);
    const existing = tickets.find((ticket) => ticket.id === (opened.body as SupportTicket).id);
    expect(existing?.messages).toHaveLength(1);
  });

  // AC2
  it('keeps one ticket when the event is delivered again, in parallel and after it was closed', async () => {
    const booking = await submit({ stars: 2 });

    await Promise.all(Array.from({ length: 10 }, () => deliver(booking.id)));
    const first = await recordsOf(booking.id);
    expect(first.tickets).toHaveLength(1);
    expect(first.tickets[0].messages).toHaveLength(1);
    expect(first.tickets[0].history).toHaveLength(1);
    expect(first.audit).toHaveLength(1);
    expect(first.outbox).toHaveLength(2);

    await deliver(booking.id);
    expect(await recordsOf(booking.id)).toEqual(first);

    await as(customer).post(`/support/tickets/${first.tickets[0].id}/resolve`).expect(200);
    const closed = await recordsOf(booking.id);
    await deliver(booking.id);
    expect(await recordsOf(booking.id)).toEqual(closed);
  });

  // Lỗi phải tới được relay để giao lại, và lần lỗi không được để lại ticket thiếu tin.
  it('opens the ticket on the next delivery when the first one fails halfway', async () => {
    const booking = await submit({ stars: 2 });
    jest.spyOn(worker.get(AuditService), 'record').mockRejectedValueOnce(new Error('db down'));

    await expect(deliver(booking.id)).rejects.toThrow('db down');
    expect(await ticketsOf(booking.id)).toEqual([]);

    await deliver(booking.id);
    const tickets = await ticketsOf(booking.id);
    expect(tickets.map((ticket) => ticket.messages.length)).toEqual([1]);
  });
});
