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

  const createTechnician = async (withProfile = true) => {
    const email = `tech-${unique()}@homecare.test`;
    const user = await prisma.user.create({
      data: {
        email,
        fullName: 'Kỹ thuật viên kiểm thử',
        role: 'TECHNICIAN',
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
