import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse } from '@homecare/shared';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { BookingTransitionService } from '../src/modules/booking';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('Technician jobs (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let customerId: string;
  let serviceId: string;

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
        ...(withProfile ? { technicianProfile: { create: {} } } : {}),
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
        subtotal: 100_000,
        total: 100_000,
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
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    const customer = await registerCustomer();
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
    expect(response.body.map((job: { id: string }) => job.id)).toContain(own.id);
    expect(response.body).toHaveLength(1);
    expect(JSON.stringify(response.body)).not.toContain('0900000000');
    expect(JSON.stringify(response.body)).not.toContain('customer@example.com');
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

  it('accepts location only from the assigned technician and applies the system geofence', async () => {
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

    const outsideRecordedAt = Date.now() - 1_000;
    const outside = await sendLocation(technician.token, booking.id, {
      lat: 10.78,
      accuracy: 15,
      recordedAt: new Date(outsideRecordedAt).toISOString(),
    }).expect(201);
    expect(outside.body.status).toBe('EN_ROUTE');
    const delayed = await sendLocation(technician.token, booking.id, {
      accuracy: 15,
      recordedAt: new Date(outsideRecordedAt - 1_000).toISOString(),
    }).expect(201);
    expect(delayed.body.status).toBe('EN_ROUTE');
    await transition(technician.token, booking.id, { to: 'ARRIVED' }).expect(403);

    const inside = await sendLocation(technician.token, booking.id, { accuracy: 15 }).expect(201);
    expect(inside.body).toMatchObject({ status: 'ARRIVED', version: 1 });
    const history = await prisma.bookingStatusHistory.findFirstOrThrow({
      where: { bookingId: booking.id, to: 'ARRIVED' },
    });
    expect(history.actorRole).toBe('SYSTEM');
    expect(history.metadata).toMatchObject({ manualArrival: false });
    await sendLocation(technician.token, booking.id).expect(409);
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

    const geofenceBooking = await createBooking({
      technicianId: technician.id,
      status: 'EN_ROUTE',
    });
    await app
      .get(BookingTransitionService)
      .transition(geofenceBooking.id, 'ARRIVED', { kind: 'SYSTEM' }, {});
    await transition(technician.token, geofenceBooking.id, noShow).expect(200);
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
    const reportBody = {
      beforePhotoKey: `technician-jobs/${technician.id}/${inProgress.id}/before/photo.jpg`,
      afterPhotoKey: `technician-jobs/${technician.id}/${inProgress.id}/after/photo.jpg`,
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
