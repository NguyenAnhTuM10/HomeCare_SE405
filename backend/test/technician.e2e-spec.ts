import { io } from 'socket.io-client';
import type { AddressInfo } from 'node:net';
import { ClientEvent, ServerEvent, RealtimeNamespace } from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { technicianReportPhotoMaxBytes, type AuthResponse } from '@homecare/shared';
import type { Server } from 'node:http';
import request from 'supertest';
import sharp from 'sharp';
import { AppModule } from '../src/app.module';
import { StorageService } from '../src/infra/storage';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { PasswordService } from '../src/modules/identity/password.service';

import { simulateRoute } from '../scripts/simulate-route';
const API = '/api/v1';
const PASSWORD = 'Secret123';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('Technician jobs (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let customerToken: string;
  let customerId: string;
  let serviceId: string;

  it('restricts onsite state to the assigned technician', async () => {
    const tech = await createTechnician(),
      other = await createTechnician();
    const job = await createBooking({ technicianId: tech.id, status: 'ARRIVED' });
    const url = API + '/technician/jobs/' + job.id + '/onsite';
    await request(http)
      .get(url)
      .set('Authorization', 'Bearer ' + customerToken)
      .expect(403);
    await request(http)
      .get(url)
      .set('Authorization', 'Bearer ' + other.token)
      .expect(404);
    await request(http)
      .get(url)
      .set('Authorization', 'Bearer ' + tech.token)
      .expect(200)
      .expect(({ body }) => expect(body.canReportNoShow).toBe(false));
  });
  it('requires both post-arrival contact and fifteen minutes', async () => {
    const tech = await createTechnician();
    const job = await createBooking({ technicianId: tech.id, status: 'ARRIVED' });
    const auth = 'Bearer ' + tech.token;
    const check = async (expected: boolean) => {
      const response = await request(http)
        .get(API + '/technician/jobs/' + job.id + '/onsite')
        .set('Authorization', auth)
        .expect(200);
      expect(response.body.canReportNoShow).toBe(expected);
    };
    const arrival = await prisma.bookingStatusHistory.create({
      data: {
        bookingId: job.id,
        from: 'EN_ROUTE',
        to: 'ARRIVED',
        createdAt: new Date(Date.now() - 900000),
      },
    });
    await check(false);
    await prisma.bookingStatusHistory.update({
      where: { id: arrival.id },
      data: { createdAt: new Date(Date.now() - 840000) },
    });
    await request(http)
      .post(API + '/chats/' + job.id + '/messages')
      .set('Authorization', auth)
      .send({ body: 'Tôi đã đến' })
      .expect(201);
    await check(false);
    await prisma.bookingStatusHistory.update({
      where: { id: arrival.id },
      data: { createdAt: new Date(Date.now() - 900000) },
    });
    await check(true);
  });
  const registerCustomer = async () => {
    const response = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({
        fullName: 'Khách kiểm thử',
        email: `customer-${unique()}@example.com`,
        password: PASSWORD,
      })
      .expect(201);
    return response.body as AuthResponse;
  };

  const createTechnician = (withProfile = true) => createStaff('TECHNICIAN', withProfile);

  const createStaff = async (role: 'TECHNICIAN' | 'ADMIN', withProfile = false) => {
    const email = `tech-${unique()}@homecare.test`;
    const user = await prisma.user.create({
      data: {
        email,
        fullName: 'Kỹ thuật viên kiểm thử',
        role,
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
        ...(withProfile ? { technicianProfile: { create: { isOnline: true } } } : {}),
      },
    });
    const auth = await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    return { id: user.id, token: (auth.body as AuthResponse).accessToken };
  };

  const createBooking = async (
    options: {
      technicianId?: string;
      status?:
        | 'PENDING_DISPATCH'
        | 'ASSIGNED'
        | 'EN_ROUTE'
        | 'ARRIVED'
        | 'IN_PROGRESS'
        | 'WORK_DONE'
        | 'COMPLETED'
        | 'CANCELLED';
      scheduledStart?: Date;
      completedAt?: Date;
      parentBookingId?: string;
      total?: number;
    } = {},
  ) => {
    const scheduledStart = options.scheduledStart ?? new Date(Date.now() + 60 * 60 * 1000);
    const booking = await prisma.booking.create({
      data: {
        code: `HC-${unique()}`,
        customerId,
        technicianId: options.technicianId,
        serviceId,
        addressSnapshot: {
          label: 'Nhà',
          line1: '12 Đường A',
          ward: 'Phường 1',
          district: 'Quận 1',
          city: 'TP.HCM',
          phone: '0900000000',
          email: 'customer@example.com',
        },
        lat: 10.77,
        lng: 106.7,
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + 60 * 60 * 1000),
        status: options.status ?? 'ASSIGNED',
        paymentMethod: 'CASH',
        parentBookingId: options.parentBookingId,
        subtotal: options.total ?? 100_000,
        total: options.total ?? 100_000,
      },
    });
    if (options.completedAt) {
      await prisma.bookingStatusHistory.create({
        data: {
          bookingId: booking.id,
          from: 'IN_PROGRESS',
          to: 'COMPLETED',
          createdAt: options.completedAt,
        },
      });
    }
    return booking;
  };

  const jobs = (token: string, query = '') =>
    request(http).get(`${API}/technician/jobs${query}`).set('Authorization', `Bearer ${token}`);

  const transition = (token: string, bookingId: string, body: object) =>
    request(http)
      .put(`${API}/technician/jobs/${bookingId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const savePing = (
    bookingId: string,
    technicianId: string,
    accuracy: number,
    recordedAt = new Date(),
    flagged = false,
  ) =>
    prisma.locationPing.create({
      data: { bookingId, technicianId, accuracy, recordedAt, flagged, lat: 10.77, lng: 106.7 },
    });

  const sendLocation = (token: string, bookingId: string, body: object = {}) =>
    request(http)
      .post(`${API}/technician/jobs/${bookingId}/location`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        lat: 10.77,
        lng: 106.7,
        accuracy: 150,
        recordedAt: new Date().toISOString(),
        ...body,
      });

  const report = (token: string, bookingId: string, body: object) =>
    request(http)
      .post(`${API}/technician/jobs/${bookingId}/report`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    const customer = await registerCustomer();
    customerToken = customer.accessToken;
    customerId = customer.user.id;
    const service = await prisma.service.create({
      data: {
        code: `TEST-${unique()}`,
        domain: 'CLEANING',
        title: 'Dọn dẹp kiểm thử',
        description: 'Dịch vụ kiểm thử e2e',
        basePrice: 100_000,
        durationMin: 60,
      },
    });
    serviceId = service.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('only shows the signed-in technician’s active schedule for the Vietnam day', async () => {
    const tech = await createTechnician();
    const other = await createTechnician();
    const scheduledStart = new Date();
    const mine = await createBooking({ technicianId: tech.id, scheduledStart });
    await createBooking({ technicianId: other.id, scheduledStart });
    await createBooking({ technicianId: tech.id, scheduledStart: new Date(Date.now() + 86400000) });
    await createBooking({ technicianId: tech.id, status: 'COMPLETED' });
    const res = await request(http)
      .get(`${API}/technician/me`)
      .set('Authorization', `Bearer ${tech.token}`)
      .expect(200);
    expect(res.body).toMatchObject({
      assigned: 2,
      completedJobs: 1,
      today: [{ code: mine.code, scheduledStart: scheduledStart.toISOString() }],
    });
  });

  it('restricts online changes to self and blocks dispatch while offline', async () => {
    const tech = await createTechnician();
    const customer = await registerCustomer();
    const toggle = (token: string, body: object) =>
      request(http)
        .patch(`${API}/technician/me/online`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    await request(http)
      .get(`${API}/technician/me`)
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(403);
    await toggle(customer.accessToken, { isOnline: false }).expect(403);
    await toggle(tech.token, { isOnline: false, userId: customerId }).expect(400);
    const booking = await createBooking({ status: 'PENDING_DISPATCH' });
    const offer = () =>
      prisma.dispatchOffer.create({
        data: {
          bookingId: booking.id,
          technicianId: tech.id,
          expiresAt: new Date(Date.now() + 60000),
        },
      });
    await toggle(tech.token, { isOnline: false }).expect(200);
    await toggle(tech.token, { isOnline: false }).expect(200);
    await request(http)
      .get(`${API}/technician/me`)
      .set('Authorization', `Bearer ${tech.token}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ isOnline: false, assigned: 0, today: [] });
      });
    expect(await prisma.technicianOnlineHistory.count({ where: { technicianId: tech.id } })).toBe(
      1,
    );
    expect(
      await prisma.auditLog.count({
        where: { entityId: tech.id, action: 'technician.online.changed' },
      }),
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: tech.id, type: 'technician.online.changed' },
      }),
    ).toBe(1);
    await expect(offer()).rejects.toThrow('Technician unavailable');
    await toggle(tech.token, { isOnline: true }).expect(200);
    await offer();
    await toggle(tech.token, { isOnline: false }).expect(200);
    await jobs(tech.token, '?status=OFFERED').expect(200, []);
    await transition(tech.token, booking.id, { to: 'ASSIGNED' }).expect(403);
  });

  it('rejects anonymous and non-technician requests', async () => {
    await jobs('').expect(401);
    const customer = await registerCustomer();
    const denied = await jobs(customer.accessToken).expect(403);
    expect(denied.body.code).toBe('FORBIDDEN');
  });

  it('returns only the authenticated technician assignments and active jobs by default', async () => {
    const assignedTech = await createTechnician();
    const otherTech = await createTechnician();
    const own = await createBooking({ technicianId: assignedTech.id });
    await createBooking({ technicianId: otherTech.id });
    await createBooking({ technicianId: assignedTech.id, status: 'COMPLETED' });
    await createBooking({ technicianId: assignedTech.id, status: 'CANCELLED' });

    const other = await jobs(otherTech.token).expect(200);
    expect(other.body.map((job: { id: string }) => job.id)).not.toContain(own.id);
    const response = await jobs(assignedTech.token).expect(200);
    // HC-118: danh sách trả cờ bảo hành là false cho việc thường.
    expect(response.body).toEqual([expect.objectContaining({ id: own.id, warrantyRedo: false })]);
    expect(response.body).toHaveLength(1);
    expect(JSON.stringify(response.body)).not.toContain('0900000000');
    expect(JSON.stringify(response.body)).not.toContain('customer@example.com');
  });

  it('returns job detail only to the technician who can see the job', async () => {
    const owner = await createTechnician();
    const other = await createTechnician();
    const customer = await registerCustomer();
    const booking = await createBooking({ technicianId: owner.id });
    const path = `${API}/technician/jobs/${booking.id}`;
    const detail = (token: string) =>
      request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);

    await request(app.getHttpServer()).get(path).expect(401);
    await detail(customer.accessToken)
      .expect(403)
      .expect(({ body }) => {
        expect(body.code).toBe('FORBIDDEN');
      });
    await detail(other.token)
      .expect(404)
      .expect(({ body }) => {
        expect(body.code).toBe('NOT_FOUND');
      });
    await detail(owner.token)
      .expect(200)
      .expect(({ body }) => {
        // HC-118: chi tiết việc thường vẫn có cờ bảo hành bắt buộc.
        expect(body).toMatchObject({ id: booking.id, status: 'ASSIGNED', warrantyRedo: false });
      });
  });

  it('returns only pending, unexpired offers with offer-level customer details', async () => {
    const technician = await createTechnician();
    const valid = await createBooking({ status: 'PENDING_DISPATCH' });
    const expired = await createBooking({ status: 'PENDING_DISPATCH' });
    const accepted = await createBooking({ status: 'PENDING_DISPATCH' });
    await prisma.dispatchOffer.createMany({
      data: [
        {
          bookingId: valid.id,
          technicianId: technician.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 60_000),
        },
        {
          bookingId: expired.id,
          technicianId: technician.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() - 60_000),
        },
        {
          bookingId: accepted.id,
          technicianId: technician.id,
          status: 'ACCEPTED',
          expiresAt: new Date(Date.now() + 60_000),
        },
      ],
    });

    const response = await jobs(technician.token, '?status=OFFERED').expect(200);
    expect(response.body.map((job: { id: string }) => job.id)).toEqual([valid.id]);
    expect(response.body[0].customer).toMatchObject({
      fullName: null,
      address: null,
      ward: 'Phường 1',
    });
    expect(JSON.stringify(response.body)).not.toContain('12 Đường A');
    expect(JSON.stringify(response.body)).not.toContain('0900000000');
  });

  it('validates status strictly and returns a specific missing-profile code', async () => {
    const technician = await createTechnician();
    const invalid = await jobs(technician.token, '?status=bogus').expect(400);
    expect(invalid.body.code).toBe('VALIDATION_FAILED');
    await jobs(technician.token, '?unexpected=true').expect(400);

    const withoutProfile = await createTechnician(false);
    const missing = await jobs(withoutProfile.token).expect(404);
    expect(missing.body.code).toBe('TECHNICIAN_PROFILE_MISSING');
  });

  it('filters completed jobs and hides name and street after 24 hours', async () => {
    const technician = await createTechnician();
    const completed = await createBooking({
      technicianId: technician.id,
      status: 'COMPLETED',
      completedAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    await createBooking({ technicianId: technician.id, status: 'CANCELLED' });

    const response = await jobs(technician.token, '?status=COMPLETED').expect(200);
    expect(response.body.map((job: { id: string }) => job.id)).toEqual([completed.id]);
    expect(response.body[0].customer).toMatchObject({
      fullName: null,
      address: null,
      ward: 'Phường 1',
      district: 'Quận 1',
    });
  });

  it('opens a completed job for its own technician and keeps the 24 hour privacy rule', async () => {
    const technician = await createTechnician();
    const other = await createTechnician();
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);
    const recent = await createBooking({
      technicianId: technician.id,
      status: 'COMPLETED',
      completedAt: hoursAgo(1),
    });
    const old = await createBooking({
      technicianId: technician.id,
      status: 'COMPLETED',
      completedAt: hoursAgo(25),
    });

    // Vừa thu tiền xong, thợ vẫn mở lại được việc kèm tên khách.
    const opened = await jobs(technician.token, `/${recent.id}`).expect(200);
    expect(opened.body).toMatchObject({ id: recent.id, status: 'COMPLETED' });
    expect(opened.body.customer.fullName).not.toBeNull();
    // Quá 24 giờ thì ẩn tên và số nhà, đúng như khi lọc danh sách.
    const hidden = await jobs(technician.token, `/${old.id}`).expect(200);
    expect(hidden.body.customer).toMatchObject({ fullName: null, address: null });
    // Thợ khác không mở được, và danh sách mặc định vẫn chỉ có việc đang làm.
    await jobs(other.token, `/${recent.id}`).expect(404);
    expect((await jobs(technician.token).expect(200)).body).toEqual([]);
  });

  it('paginates by the last booking id and respects the requested limit', async () => {
    const technician = await createTechnician();
    const first = await createBooking({
      technicianId: technician.id,
      scheduledStart: new Date(Date.now() + 60 * 60 * 1000),
    });
    const second = await createBooking({
      technicianId: technician.id,
      scheduledStart: new Date(Date.now() + 2 * 60 * 60 * 1000),
    });

    const page1 = await jobs(technician.token, '?limit=1').expect(200);
    expect(page1.body).toHaveLength(1);
    expect(page1.body[0].id).toBe(first.id);
    const page2 = await jobs(technician.token, `?limit=1&cursor=${page1.body[0].id}`).expect(200);
    expect(page2.body.map((job: { id: string }) => job.id)).toEqual([second.id]);
    await jobs(technician.token, `?status=COMPLETED&cursor=${page1.body[0].id}`).expect(404);
  });

  it('revalidates offline progress and replays only the original technician request', async () => {
    const owner = await createTechnician();
    const other = await createTechnician();
    const job = await createBooking({ technicianId: owner.id });
    const sync = (token: string, body: object = { to: 'EN_ROUTE' }, key = job.id) =>
      request(app.getHttpServer())
        .put(`${API}/technician/jobs/${job.id}/progress`)
        .set('Authorization', 'Bearer ' + token)
        .set('Idempotency-Key', key)
        .send({ expectedScheduledStart: job.scheduledStart.toISOString(), ...body });
    await sync(
      owner.token,
      { to: 'EN_ROUTE', expectedScheduledStart: new Date(0).toISOString() },
      other.id,
    ).expect(409);
    await sync(owner.token, { to: 'ASSIGNED' }).expect(400);
    await sync(owner.token, { to: 'EN_ROUTE', receivedAt: new Date().toISOString() }).expect(400);
    await sync(owner.token).expect(200);
    await sync(owner.token).expect(200).expect('Idempotent-Replayed', 'true');
    await sync(other.token).expect(403);
    await sync(customerToken).expect(403);
    await sync(owner.token, { to: 'ARRIVED' }).expect(409);
    await sync(owner.token, { to: 'IN_PROGRESS' }, owner.id).expect(400);
  });

  it('changes job status through the booking state machine and writes history, audit and outbox', async () => {
    const technician = await createTechnician();
    const otherTechnician = await createTechnician();
    const booking = await createBooking({ technicianId: technician.id });

    await transition(technician.token, booking.id, { to: 'IN_PROGRESS' })
      .expect(400)
      .then((response) => expect(response.body.code).toBe('BOOKING_INVALID_TRANSITION'));
    await transition(technician.token, booking.id, { to: 'WORK_DONE' }).expect(400);
    await transition(otherTechnician.token, booking.id, { to: 'EN_ROUTE' })
      .expect(403)
      .then((response) => expect(response.body.code).toBe('BOOKING_TRANSITION_FORBIDDEN'));
    const customer = await registerCustomer();
    await transition(customer.accessToken, booking.id, { to: 'EN_ROUTE' }).expect(403);

    await transition(technician.token, booking.id, { to: 'EN_ROUTE' })
      .expect(200)
      .then((response) => expect(response.body).toMatchObject({ status: 'EN_ROUTE', version: 1 }));
    await sendLocation(technician.token, booking.id)
      .expect(201)
      .then((response) => expect(response.body).toMatchObject({ status: 'EN_ROUTE', version: 1 }));
    await expect(
      prisma.locationPing.findFirst({
        where: { bookingId: booking.id, technicianId: technician.id },
      }),
    ).resolves.toMatchObject({ accuracy: 150 });
    await transition(technician.token, booking.id, { to: 'ARRIVED' })
      .expect(200)
      .then((response) => expect(response.body).toMatchObject({ status: 'ARRIVED', version: 2 }));
    await transition(technician.token, booking.id, { to: 'IN_PROGRESS' })
      .expect(200)
      .then((response) =>
        expect(response.body).toMatchObject({ status: 'IN_PROGRESS', version: 3 }),
      );

    const history = await prisma.bookingStatusHistory.findMany({
      where: { bookingId: booking.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(history.map(({ to }) => to)).toEqual(['EN_ROUTE', 'ARRIVED', 'IN_PROGRESS']);
    expect(history[1].metadata).toMatchObject({ manualArrival: true });
    expect(
      await prisma.auditLog.count({ where: { entityType: 'booking', entityId: booking.id } }),
    ).toBe(3);
    expect(
      await prisma.outboxEvent.count({
        where: {
          aggregateType: 'booking',
          aggregateId: booking.id,
          type: 'booking.status_changed',
        },
      }),
    ).toBe(3);
  });

  it('shares GPS limits and authorization across socket and HTTP', async () => {
    const tech = await createTechnician();
    const other = await createTechnician();
    const booking = await createBooking({ technicianId: tech.id, status: 'EN_ROUTE' });
    const connect = (token: string) =>
      io('http://127.0.0.1:' + (http.address() as AddressInfo).port + RealtimeNamespace, {
        auth: { token },
        transports: ['websocket'],
        reconnection: false,
      });
    const customer = connect(customerToken),
      sender = connect(tech.token),
      stranger = connect(other.token);
    try {
      await Promise.all(
        [customer, sender, stranger].map(
          (socket) =>
            new Promise<void>((resolve, reject) => {
              socket.once(ServerEvent.READY, () => resolve());
              socket.once('connect_error', reject);
            }),
        ),
      );
      const payload = {
        bookingId: booking.id,
        lat: 10.77,
        lng: 106.7,
        recordedAt: Date.now() - 1000,
      };
      const send = (socket: typeof sender, data: object = payload) =>
        socket.timeout(3000).emitWithAck(ClientEvent.LOCATION_UPDATE, data);
      await expect(send(customer)).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' });
      await expect(send(stranger)).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });
      await expect(send(sender, { ...payload, technicianId: other.id })).resolves.toMatchObject({
        ok: false,
        code: 'VALIDATION_FAILED',
      });
      const received = new Promise((resolve) =>
        customer.once(ServerEvent.TECHNICIAN_LOCATION, resolve),
      );
      await expect(send(sender)).resolves.toEqual({ ok: true });
      await expect(received).resolves.toMatchObject({ bookingId: booking.id, etaSeconds: 0 });
      await sendLocation(tech.token, booking.id).expect(429);
    } finally {
      customer.close();
      sender.close();
      stranger.close();
    }
  });
  it('only accepts in-progress GPS from the assigned technician', async () => {
    const tech = await createTechnician();
    const other = await createTechnician();
    const booking = await createBooking({ technicianId: tech.id, status: 'IN_PROGRESS' });
    await sendLocation(customerToken, booking.id).expect(403);
    await sendLocation(other.token, booking.id).expect(404);
    await sendLocation(tech.token, booking.id, { mocked: false }).expect(201);
    const done = await createBooking({ technicianId: other.id, status: 'WORK_DONE' });
    await sendLocation(other.token, done.id).expect(409);
  });
  it('flags mocked GPS and denies manual arrival', async () => {
    const tech = await createTechnician();
    const booking = await createBooking({ technicianId: tech.id, status: 'EN_ROUTE' });
    await sendLocation(customerToken, booking.id).expect(403);
    await sendLocation(tech.token, booking.id, { mocked: true }).expect(201);
    expect(await prisma.locationPing.findFirst({ where: { bookingId: booking.id } })).toMatchObject(
      { flagged: true },
    );
    await transition(tech.token, booking.id, { to: 'ARRIVED' }).expect(403);
  });
  it('HC-52 derives arrival only from assigned GPS and commits one system transition', async () => {
    const tech = await createTechnician();
    const other = await createTechnician();
    const booking = await createBooking({ technicianId: tech.id, status: 'EN_ROUTE' });
    const bookingId = booking.id;
    const at = new Date(Date.now() - 10000);
    await prisma.locationPing.create({
      data: {
        bookingId,
        technicianId: tech.id,
        lat: 10.771,
        lng: 106.7,
        accuracy: 15,
        recordedAt: at,
        receivedAt: at,
        flagged: false,
      },
    });
    const fix = { accuracy: 100 };
    await sendLocation(customerToken, bookingId, fix).expect(403);
    await sendLocation(other.token, bookingId, fix).expect(404);
    await sendLocation(tech.token, bookingId, { ...fix, to: 'ARRIVED' }).expect(400);
    await transition(tech.token, bookingId, { to: 'ARRIVED' }).expect(403);
    const result = await sendLocation(tech.token, bookingId, fix).expect(201);
    expect(result.body).toMatchObject({ status: 'ARRIVED', version: 1 });
    await sendLocation(tech.token, bookingId, fix).expect(409);
    expect(await prisma.bookingStatusHistory.findMany({ where: { bookingId } })).toMatchObject([
      {
        from: 'EN_ROUTE',
        to: 'ARRIVED',
        actorRole: 'SYSTEM',
        actorId: null,
        metadata: { manualArrival: false },
      },
    ]);
    expect(
      await prisma.auditLog.count({
        where: { entityId: bookingId, action: 'booking.status_changed' },
      }),
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: bookingId, type: 'booking.status_changed' },
      }),
    ).toBe(1);
  });

  it('limits the live map to admins', async () => {
    const admin = await createStaff('ADMIN');
    const tech = await createTechnician();
    const job = await createBooking({ technicianId: tech.id, status: 'EN_ROUTE' });
    const read = (token: string) =>
      request(http)
        .get(API + '/admin/live')
        .set('Authorization', 'Bearer ' + token);
    await request(http)
      .get(API + '/admin/live')
      .expect(401);
    const denied = await read(customerToken).expect(403);
    expect(denied.body.code).toBe('FORBIDDEN');
    await read(tech.token).expect(403);
    await sendLocation(tech.token, job.id, { accuracy: 15 }).expect(201);
    const response = await read(admin.token).expect(200);
    expect(response.body).toContainEqual(
      expect.objectContaining({ code: job.code, status: 'EN_ROUTE' }),
    );
  });

  it('rejects demo routes from customers and unrelated technicians, then tracks the owner to arrival', async () => {
    const owner = await createTechnician();
    const other = await createTechnician();
    const job = await createBooking({ technicianId: owner.id, status: 'EN_ROUTE' });
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('Missing test port');
    const run = (token: string) =>
      simulateRoute(
        {
          bookingId: job.id,
          points: [
            { lat: 10.7711, lng: 106.7 },
            { lat: 10.77, lng: 106.7 },
          ],
        },
        token,
        address.port,
      );
    await expect(run(customerToken)).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(run(other.token)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(await prisma.locationPing.count({ where: { bookingId: job.id } })).toBe(0);
    await expect(run(owner.token)).resolves.toBe('ARRIVED');
    expect(
      await prisma.bookingStatusHistory.count({ where: { bookingId: job.id, to: 'ARRIVED' } }),
    ).toBe(1);
  });

  it('records a GPS fix at the booking coordinates without changing the booking status', async () => {
    const technician = await createTechnician();
    const otherTechnician = await createTechnician();
    const booking = await createBooking({ technicianId: technician.id, status: 'EN_ROUTE' });

    await sendLocation('', booking.id).expect(401);
    await sendLocation(otherTechnician.token, booking.id).expect(404);
    await sendLocation(technician.token, booking.id, { technicianId: otherTechnician.id }).expect(
      400,
    );
    await sendLocation(technician.token, booking.id, {
      recordedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
    }).expect(400);
    expect(await prisma.locationPing.count({ where: { bookingId: booking.id } })).toBe(0);

    const recordedAt = Date.now() - 1_000;
    const inside = await sendLocation(technician.token, booking.id, {
      accuracy: 15,
      recordedAt: new Date(recordedAt).toISOString(),
    }).expect(201);
    expect(inside.body).toMatchObject({ status: 'EN_ROUTE', version: 0 });
    await expect(prisma.booking.findUnique({ where: { id: booking.id } })).resolves.toMatchObject({
      status: 'EN_ROUTE',
      version: 0,
    });
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: booking.id } })).toBe(0);

    const delayed = await sendLocation(technician.token, booking.id, {
      accuracy: 150,
      recordedAt: new Date(recordedAt - 1_000).toISOString(),
    }).expect(201);
    expect(delayed.body.status).toBe('EN_ROUTE');
    expect(await prisma.locationPing.findMany({ where: { bookingId: booking.id } })).toEqual([
      expect.objectContaining({ technicianId: technician.id, accuracy: 15 }),
    ]);
    await transition(technician.token, booking.id, { to: 'ARRIVED' }).expect(403);
  });

  it('requires recent, unflagged weak GPS from the assigned technician and booking', async () => {
    const technician = await createTechnician();
    const otherTechnician = await createTechnician();
    const booking = await createBooking({ technicianId: technician.id, status: 'EN_ROUTE' });
    const otherBooking = await createBooking({
      technicianId: technician.id,
      status: 'EN_ROUTE',
      scheduledStart: booking.scheduledEnd,
    });
    const expectDenied = async () => {
      const response = await transition(technician.token, booking.id, { to: 'ARRIVED' }).expect(
        403,
      );
      expect(response.body.code).toBe('BOOKING_TRANSITION_FORBIDDEN');
    };

    await expectDenied();
    await savePing(booking.id, otherTechnician.id, 150);
    await savePing(otherBooking.id, technician.id, 150);
    await savePing(booking.id, technician.id, 150, new Date(Date.now() - 3 * 60_000));
    await expectDenied();
    await savePing(booking.id, technician.id, 150, new Date(), true);
    await expectDenied();
    await savePing(booking.id, technician.id, 150, new Date(Date.now() - 1_000));
    await savePing(booking.id, technician.id, 20);
    await expectDenied();
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: booking.id } })).toBe(0);
    await expect(prisma.booking.findUnique({ where: { id: booking.id } })).resolves.toMatchObject({
      status: 'EN_ROUTE',
      version: 0,
    });
  });

  it('blocks no-show after manual arrival until admin approval', async () => {
    const technician = await createTechnician();
    const admin = await createStaff('ADMIN');
    const booking = await createBooking({ technicianId: technician.id, status: 'EN_ROUTE' });
    await savePing(booking.id, technician.id, 150);
    await transition(technician.token, booking.id, { to: 'ARRIVED' }).expect(200);
    const history = await prisma.bookingStatusHistory.findFirstOrThrow({
      where: { bookingId: booking.id, to: 'ARRIVED' },
    });

    await prisma.bookingStatusHistory.update({
      where: { id: history.id },
      data: { createdAt: new Date(Date.now() - 16 * 60_000) },
    });
    await request(http)
      .post(`${API}/chats/${booking.id}/messages`)
      .set('Authorization', `Bearer ${technician.token}`)
      .send({ body: 'I am waiting at the door.' })
      .expect(201);

    const noShow = { to: 'CANCELLED', cancelReasonCode: 'CUSTOMER_NO_SHOW' };
    const blocked = await transition(technician.token, booking.id, noShow).expect(409);
    expect(blocked.body.code).toBe('BOOKING_GUARD_FAILED');

    const list = (token: string) =>
      request(http)
        .get(`${API}/admin/bookings/manual-arrivals`)
        .set('Authorization', `Bearer ${token}`);
    const approve = (token: string, bookingId: string) =>
      request(http)
        .put(`${API}/admin/bookings/${bookingId}/manual-arrivals/${history.id}/approval`)
        .set('Authorization', `Bearer ${token}`);

    await request(http).get(`${API}/admin/bookings/manual-arrivals`).expect(401);
    await list(technician.token).expect(403);
    await approve(technician.token, booking.id).expect(403);
    const pending = await list(admin.token).expect(200);
    expect(pending.body).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: history.id, bookingId: booking.id })]),
    );
    await approve(admin.token, 'invalid').expect(400);
    await approve(admin.token, admin.id).expect(404);
    await approve(admin.token, booking.id).expect(204);
    await approve(admin.token, booking.id).expect(404);
    const remaining = await list(admin.token).expect(200);
    expect(remaining.body).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: history.id })]),
    );
    await transition(technician.token, booking.id, noShow).expect(200);
  });

  it('cancels a free warranty redo for customer no-show without assessing a fee', async () => {
    const technician = await createTechnician();
    const parent = await createBooking({ technicianId: technician.id, status: 'COMPLETED' });
    const redo = await createBooking({
      technicianId: technician.id,
      status: 'ARRIVED',
      parentBookingId: parent.id,
      total: 0,
    });
    await prisma.bookingStatusHistory.create({
      data: {
        bookingId: redo.id,
        from: 'EN_ROUTE',
        to: 'ARRIVED',
        actorRole: 'SYSTEM',
        createdAt: new Date(Date.now() - 16 * 60_000),
      },
    });
    await request(http)
      .post(`${API}/chats/${redo.id}/messages`)
      .set('Authorization', `Bearer ${technician.token}`)
      .send({ body: 'Tôi đã đến và đang chờ.' })
      .expect(201);

    await transition(technician.token, redo.id, {
      to: 'CANCELLED',
      cancelReasonCode: 'CUSTOMER_NO_SHOW',
    })
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe('CANCELLED'));

    expect(await prisma.customerDebt.count({ where: { bookingId: redo.id } })).toBe(0);
    const action = 'booking.cancellation_fee_assessed';
    expect(await prisma.outboxEvent.count({ where: { aggregateId: redo.id, type: action } })).toBe(
      0,
    );
    expect(await prisma.auditLog.count({ where: { entityId: redo.id, action } })).toBe(0);
  });

  it('limits successful manual arrivals per technician across concurrent bookings', async () => {
    const technician = await createTechnician();
    const firstStart = Date.now() + 60 * 60_000;
    const bookings = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        createBooking({
          technicianId: technician.id,
          status: 'EN_ROUTE',
          scheduledStart: new Date(firstStart + index * 60 * 60_000),
        }),
      ),
    );
    await Promise.all(bookings.map((booking) => savePing(booking.id, technician.id, 150)));
    const outcomes = await Promise.all(
      bookings.map((booking) => transition(technician.token, booking.id, { to: 'ARRIVED' })),
    );
    expect(outcomes.map(({ status }) => status).sort()).toEqual([200, 200, 200, 429]);
    expect(outcomes.find(({ status }) => status === 429)?.body.code).toBe('RATE_LIMITED');
  });

  it('accepts only the technician own active offer and records assignment atomically', async () => {
    const technician = await createTechnician();
    const otherTechnician = await createTechnician();
    const booking = await createBooking({ status: 'PENDING_DISPATCH' });
    const missingOffer = await transition(technician.token, booking.id, { to: 'ASSIGNED' }).expect(
      409,
    );
    expect(missingOffer.body.code).toBe('BOOKING_INVALID_TRANSITION');

    const offer = await prisma.dispatchOffer.create({
      data: {
        bookingId: booking.id,
        technicianId: technician.id,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const siblingOffer = await prisma.dispatchOffer.create({
      data: {
        bookingId: booking.id,
        technicianId: otherTechnician.id,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const response = await transition(technician.token, booking.id, { to: 'ASSIGNED' }).expect(200);
    expect(response.body).toMatchObject({ status: 'ASSIGNED', version: 1 });
    expect(await prisma.dispatchOffer.findUniqueOrThrow({ where: { id: offer.id } })).toMatchObject(
      {
        status: 'ACCEPTED',
        respondedAt: expect.any(Date),
      },
    );
    expect(
      await prisma.dispatchOffer.findUniqueOrThrow({ where: { id: siblingOffer.id } }),
    ).toMatchObject({ status: 'EXPIRED' });
    const staleOfferJobs = await jobs(otherTechnician.token, '?status=OFFERED').expect(200);
    expect(staleOfferJobs.body.map((job: { id: string }) => job.id)).not.toContain(booking.id);
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: booking.id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: booking.id } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { aggregateId: booking.id } })).toBe(1);
  });

  it('serializes two technicians concurrently accepting offers for one booking', async () => {
    const firstTechnician = await createTechnician();
    const secondTechnician = await createTechnician();
    const booking = await createBooking({ status: 'PENDING_DISPATCH' });
    await prisma.dispatchOffer.createMany({
      data: [firstTechnician, secondTechnician].map(({ id }) => ({
        bookingId: booking.id,
        technicianId: id,
        status: 'PENDING' as const,
        expiresAt: new Date(Date.now() + 60_000),
      })),
    });

    const responses = await Promise.all(
      [firstTechnician, secondTechnician].map(({ token }) =>
        transition(token, booking.id, { to: 'ASSIGNED' }).then((response) => ({
          status: response.status,
          body: response.body,
        })),
      ),
    );
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
      status: 'ASSIGNED',
      version: 1,
    });
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: booking.id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: booking.id } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { aggregateId: booking.id } })).toBe(1);
  });

  it('requires two distinct object keys, moves only IN_PROGRESS to WORK_DONE, and rejects duplicate reports', async () => {
    const technician = await createTechnician();
    const otherTechnician = await createTechnician();
    const assigned = await createBooking({
      technicianId: technician.id,
      scheduledStart: new Date(Date.now() + 60 * 60 * 1000),
    });
    const inProgress = await createBooking({
      technicianId: technician.id,
      status: 'IN_PROGRESS',
      scheduledStart: new Date(Date.now() + 4 * 60 * 60 * 1000),
    });
    const storage = app.get(StorageService);
    const issue = (token: string, bookingId: string, phase: 'before' | 'after') =>
      request(http)
        .post(`${API}/technician/jobs/${bookingId}/report/photos`)
        .set('Authorization', `Bearer ${token}`)
        .send({ phase });
    const png = await sharp({
      create: { width: 2, height: 2, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    const corruptPng = Buffer.from(png);
    // Corrupt the compressed pixels while keeping the PNG signature, IHDR and IEND intact.
    const imageDataOffset = corruptPng.indexOf('IDAT') + 4;
    corruptPng[imageDataOffset] ^= 0xff;
    const upload = (token: string, url: string, bytes = png) =>
      request(http)
        .put(`${API}${url}`)
        .set('Authorization', `Bearer ${token}`)
        .attach('photo', bytes, {
          filename: 'test.png',
          contentType: 'image/png',
        });
    const customer = await registerCustomer();
    await issue(customer.accessToken, inProgress.id, 'before')
      .expect(403)
      .then((response) => expect(response.body.code).toBe('FORBIDDEN'));
    await issue(otherTechnician.token, inProgress.id, 'before')
      .expect(403)
      .then((response) => expect(response.body.code).toBe('FORBIDDEN'));
    await issue(technician.token, assigned.id, 'before')
      .expect(409)
      .then((response) => expect(response.body.code).toBe('BOOKING_INVALID_TRANSITION'));
    const before = (await issue(technician.token, inProgress.id, 'before').expect(201)).body;
    const after = (await issue(technician.token, inProgress.id, 'after').expect(201)).body;
    const unused = (await issue(technician.token, inProgress.id, 'after').expect(201)).body;
    await upload(customer.accessToken, before.uploadUrl).expect(403);
    await upload(otherTechnician.token, before.uploadUrl).expect(403);
    await upload(technician.token, before.uploadUrl.replace('phase=before', 'phase=after')).expect(
      403,
    );
    await upload(technician.token, before.uploadUrl, Buffer.from('not a photo')).expect(400);
    await upload(
      technician.token,
      before.uploadUrl,
      Buffer.alloc(technicianReportPhotoMaxBytes + 1),
    )
      .expect(413)
      .then((response) => expect(response.body.code).toBe('VALIDATION_FAILED'));
    await expect(storage.head(before.objectKey)).resolves.toBeNull();
    const reportBody = {
      checkedItems: ['scope', 'result', 'cleanup'],
      beforePhotoKey: before.objectKey,
      afterPhotoKey: after.objectKey,
      note: 'Đã thay linh kiện và kiểm tra hoạt động.',
    };

    await report(technician.token, assigned.id, reportBody)
      .expect(409)
      .then((response) => expect(response.body.code).toBe('BOOKING_INVALID_TRANSITION'));
    await report(otherTechnician.token, inProgress.id, reportBody)
      .expect(403)
      .then((response) => expect(response.body.code).toBe('FORBIDDEN'));
    await report(technician.token, inProgress.id, {
      ...reportBody,
      afterPhotoKey: reportBody.beforePhotoKey,
    }).expect(400);
    await report(technician.token, inProgress.id, {
      beforePhotoKey: reportBody.beforePhotoKey,
    }).expect(400);
    await report(technician.token, inProgress.id, {
      ...reportBody,
      beforePhotoKey: `technician-jobs/${technician.id}/${assigned.id}/before/photo.jpg`,
    }).expect(400);
    await report(technician.token, inProgress.id, {
      ...reportBody,
      privateContact: '0900000000',
    }).expect(400);

    await upload(technician.token, before.uploadUrl).expect(204);
    await upload(technician.token, before.uploadUrl)
      .expect(409)
      .then((response) => expect(response.body.code).toBe('CONFLICT'));
    await expect(storage.head(before.objectKey)).resolves.toEqual({
      size: png.length,
      contentType: 'image/png',
    });
    await upload(technician.token, after.uploadUrl, corruptPng)
      .expect(400)
      .then((response) => expect(response.body.code).toBe('VALIDATION_FAILED'));
    await expect(storage.head(after.objectKey)).resolves.toBeNull();
    await report(technician.token, inProgress.id, reportBody)
      .expect(400)
      .then((response) => expect(response.body.code).toBe('VALIDATION_FAILED'));
    expect(await prisma.jobReport.count({ where: { bookingId: inProgress.id } })).toBe(0);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: inProgress.id } })).toMatchObject({
      status: 'IN_PROGRESS',
      version: 0,
    });
    await upload(technician.token, after.uploadUrl).expect(204);
    await report(technician.token, inProgress.id, {
      ...reportBody,
      checkedItems: ['scope', 'result'],
    })
      .expect(400)
      .then((response) => expect(response.body.code).toBe('TECHNICIAN_CHECKLIST_INCOMPLETE'));
    expect(await prisma.jobReport.count({ where: { bookingId: inProgress.id } })).toBe(0);
    const response = await report(technician.token, inProgress.id, reportBody).expect(201);
    expect(response.body).toMatchObject({
      bookingId: inProgress.id,
      status: 'WORK_DONE',
      version: 1,
      beforePhotoKey: reportBody.beforePhotoKey,
      afterPhotoKey: reportBody.afterPhotoKey,
    });
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: inProgress.id } })).toMatchObject({
      status: 'WORK_DONE',
      version: 1,
    });
    expect(await prisma.jobReport.count({ where: { bookingId: inProgress.id } })).toBe(1);
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: inProgress.id } })).toBe(
      1,
    );
    expect(await prisma.auditLog.count({ where: { entityId: inProgress.id } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { aggregateId: inProgress.id } })).toBe(1);

    const duplicate = await report(technician.token, inProgress.id, reportBody).expect(409);
    expect(duplicate.body.code).toBe('TECHNICIAN_REPORT_ALREADY_EXISTS');
    expect(await prisma.jobReport.count({ where: { bookingId: inProgress.id } })).toBe(1);
    await upload(technician.token, unused.uploadUrl)
      .expect(409)
      .then((late) => expect(late.body.code).toBe('BOOKING_INVALID_TRANSITION'));
    await expect(storage.head(unused.objectKey)).resolves.toBeNull();
  });

  it('rejects repair start until a quote decision is available', async () => {
    const technician = await createTechnician();
    const repairService = await prisma.service.create({
      data: {
        code: `REPAIR-${unique()}`,
        domain: 'REPAIR',
        title: 'Sửa chữa kiểm thử',
        description: 'Cần báo giá',
        basePrice: 100_000,
        durationMin: 60,
      },
    });
    const scheduledStart = new Date(Date.now() + 60 * 60 * 1000);
    const booking = await prisma.booking.create({
      data: {
        code: `HC-${unique()}`,
        customerId,
        technicianId: technician.id,
        serviceId: repairService.id,
        addressSnapshot: {},
        lat: 10.77,
        lng: 106.7,
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + 60 * 60 * 1000),
        status: 'ARRIVED',
        subtotal: 100_000,
        total: 100_000,
      },
    });

    const response = await transition(technician.token, booking.id, { to: 'IN_PROGRESS' }).expect(
      400,
    );
    expect(response.body.code).toBe('BOOKING_GUARD_FAILED');
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
      status: 'ARRIVED',
      version: 0,
    });
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: booking.id } })).toBe(0);
  });
});
