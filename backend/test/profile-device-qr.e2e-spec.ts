import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AuthResponse, DeviceQrLookupView, DeviceView } from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const deviceBody = (overrides: Record<string, unknown> = {}) => ({
  name: 'Máy lạnh phòng khách',
  type: 'Máy lạnh',
  brand: 'Daikin',
  room: 'Phòng khách',
  model: 'FTKB25UVMV',
  serial: 'SN-0001',
  ...overrides,
});

describe('Device QR, maintenance history and technician device edits (e2e, HC-50)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let serviceId: string;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const registerCustomer = async (fullName = 'Khách QR') => {
    const email = `qr-${unique()}@example.com`;
    const res = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName, email, password: PASSWORD })
      .expect(201);
    const body = res.body as AuthResponse;
    return { id: body.user.id, token: body.accessToken };
  };

  const createTechnician = async () => {
    const user = await prisma.user.create({
      data: {
        email: `qr-tech-${unique()}@homecare.test`,
        fullName: 'KTV QR',
        role: 'TECHNICIAN',
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
        technicianProfile: { create: { isOnline: true } },
      },
    });
    const token = await app
      .get(TokenService)
      .signAccessToken({ id: user.id, role: 'TECHNICIAN' }, randomUUID());
    return { id: user.id, token };
  };

  const createAdmin = async () => {
    const user = await prisma.user.create({
      data: {
        email: `qr-admin-${unique()}@homecare.test`,
        fullName: 'Admin QR',
        role: 'ADMIN',
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
      },
    });
    const token = await app
      .get(TokenService)
      .signAccessToken({ id: user.id, role: 'ADMIN' }, randomUUID());
    return { id: user.id, token };
  };

  const createDevice = async (token: string, overrides: Record<string, unknown> = {}) => {
    const res = await request(http)
      .post(`${API}/devices`)
      .set(auth(token))
      .send(deviceBody(overrides))
      .expect(201);
    return res.body as DeviceView;
  };

  const createBooking = async (
    customerId: string,
    technicianId: string | null,
    status: 'ASSIGNED' | 'EN_ROUTE' | 'ARRIVED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED',
  ) => {
    const scheduledStart = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const booking = await prisma.booking.create({
      data: {
        code: `QR-${unique()}`,
        customerId,
        technicianId,
        serviceId,
        addressSnapshot: {
          label: 'Nhà',
          line1: '1 Đường Test',
          ward: 'Phường 1',
          district: 'Quận 1',
          city: 'TP.HCM',
        },
        lat: 10.7769,
        lng: 106.7009,
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + 60 * 60 * 1000),
        status,
        subtotal: 200_000,
        total: 200_000,
      },
    });
    return booking.id;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    await prisma.deviceType.upsert({
      where: { type: 'Máy lạnh' },
      update: { domain: 'CLEANING', cycleDays: 90, serviceCode: 'cleaning-aircon' },
      create: {
        type: 'Máy lạnh',
        domain: 'CLEANING',
        cycleDays: 90,
        serviceCode: 'cleaning-aircon',
      },
    });
    const service = await prisma.service.create({
      data: {
        code: `qr-svc-${unique()}`,
        domain: 'CLEANING',
        title: 'Bảo trì máy lạnh',
        description: '',
        basePrice: 200_000,
        durationMin: 60,
      },
    });
    serviceId = service.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('chặn ẩn danh (401) và admin (403) trên các route tem QR', async () => {
    await request(http).get(`${API}/devices/qr/abc`).expect(401);
    await request(http).post(`${API}/technician/devices`).send({}).expect(401);
    const admin = await createAdmin();
    await request(http).get(`${API}/devices/qr/abc`).set(auth(admin.token)).expect(403);
    await request(http)
      .post(`${API}/technician/devices`)
      .set(auth(admin.token))
      .send({ ...deviceBody(), bookingId: randomUUID() })
      .expect(403);
  });

  it('tạo thiết bị có token QR ngẫu nhiên (không phải id) và model/serial', async () => {
    const customer = await registerCustomer();
    const device = await createDevice(customer.token);
    expect(device.model).toBe('FTKB25UVMV');
    expect(device.serial).toBe('SN-0001');
    expect(typeof device.qrToken).toBe('string');
    expect(device.qrToken.length).toBeGreaterThanOrEqual(32);
    expect(device.qrToken).not.toBe(device.id);
    expect(device.qrToken).not.toContain(device.id);

    // Client không tự đặt được token QR (zod .strict()).
    const tampered = await request(http)
      .post(`${API}/devices`)
      .set(auth(customer.token))
      .send({ ...deviceBody(), qrToken: 'attacker-token' })
      .expect(400);
    expect(tampered.body.code).toBe('VALIDATION_FAILED');

    // Chủ máy đổi token ra thiết bị; không lộ token của máy khác.
    const lookup = await request(http)
      .get(`${API}/devices/qr/${encodeURIComponent(device.qrToken)}`)
      .set(auth(customer.token))
      .expect(200);
    expect((lookup.body as DeviceQrLookupView).device).toMatchObject({
      id: device.id,
      model: 'FTKB25UVMV',
      serial: 'SN-0001',
    });
  });

  it('IDOR: khách khác quét tem trả 404; thợ không có job / job đã xong cũng 404', async () => {
    const owner = await registerCustomer();
    const stranger = await registerCustomer();
    const device = await createDevice(owner.token);

    await request(http)
      .get(`${API}/devices/qr/${encodeURIComponent(device.qrToken)}`)
      .set(auth(stranger.token))
      .expect(404);
    await request(http)
      .get(`${API}/devices/${device.id}/history`)
      .set(auth(stranger.token))
      .expect(404);

    const tech = await createTechnician();
    await request(http)
      .get(`${API}/devices/qr/${encodeURIComponent(device.qrToken)}`)
      .set(auth(tech.token))
      .expect(404);

    // Lịch đã hoàn tất/từ chối không còn là job đang chạy.
    await createBooking(owner.id, tech.id, 'COMPLETED');
    await createBooking(owner.id, tech.id, 'CANCELLED');
    await request(http)
      .get(`${API}/devices/qr/${encodeURIComponent(device.qrToken)}`)
      .set(auth(tech.token))
      .expect(404);

    // Lịch đang chạy với khách thì được xem.
    await createBooking(owner.id, tech.id, 'ASSIGNED');
    const ok = await request(http)
      .get(`${API}/devices/qr/${encodeURIComponent(device.qrToken)}`)
      .set(auth(tech.token))
      .expect(200);
    expect((ok.body as DeviceQrLookupView).device.id).toBe(device.id);
  });

  it('lịch sử chăm sóc lấy theo đúng thiết bị', async () => {
    const owner = await registerCustomer();
    const first = await createDevice(owner.token, { name: 'Máy lạnh 1' });
    const second = await createDevice(owner.token, { name: 'Máy lạnh 2' });

    const old = new Date('2026-01-10T03:00:00Z');
    const recent = new Date('2026-03-10T03:00:00Z');
    await prisma.deviceMaintenance.createMany({
      data: [
        { deviceId: first.id, userId: owner.id, performedAt: old, note: 'Lần cũ' },
        { deviceId: first.id, userId: owner.id, performedAt: recent, note: 'Lần mới' },
        { deviceId: second.id, userId: owner.id, performedAt: recent, note: 'Máy khác' },
      ],
    });

    const res = await request(http)
      .get(`${API}/devices/${first.id}/history`)
      .set(auth(owner.token))
      .expect(200);
    const rows = res.body as Array<{ deviceId: string; note: string; performedAt: string }>;
    expect(rows.map((row) => row.note)).toEqual(['Lần mới', 'Lần cũ']);
    expect(rows.every((row) => row.deviceId === first.id)).toBe(true);

    const lookup = await request(http)
      .get(`${API}/devices/qr/${encodeURIComponent(first.qrToken)}`)
      .set(auth(owner.token))
      .expect(200);
    expect((lookup.body as DeviceQrLookupView).maintenance.map((row) => row.note)).toEqual([
      'Lần mới',
      'Lần cũ',
    ]);
  });

  it('KTV chỉ đăng ký/sửa thiết bị khi lịch của chính mình đang ARRIVED/IN_PROGRESS', async () => {
    const owner = await registerCustomer();
    const otherCustomer = await registerCustomer();
    const tech = await createTechnician();
    const otherTech = await createTechnician();

    // Lịch ASSIGNED: chưa được đăng ký.
    const assignedBooking = await createBooking(owner.id, tech.id, 'ASSIGNED');
    const tooEarly = await request(http)
      .post(`${API}/technician/devices`)
      .set(auth(tech.token))
      .send({ ...deviceBody(), bookingId: assignedBooking })
      .expect(409);
    expect(tooEarly.body.code).toBe('DEVICE_BOOKING_STATE_INVALID');

    // Lịch của KTV khác: 404 (không xác nhận tồn tại).
    const otherBooking = await createBooking(owner.id, otherTech.id, 'ARRIVED');
    await request(http)
      .post(`${API}/technician/devices`)
      .set(auth(tech.token))
      .send({ ...deviceBody(), bookingId: otherBooking })
      .expect(404);

    // Lịch ARRIVED của mình: đăng ký được, gắn booking.deviceId, token ngẫu nhiên, audit + outbox.
    const arrivedBooking = await createBooking(owner.id, tech.id, 'ARRIVED');
    const created = await request(http)
      .post(`${API}/technician/devices`)
      .set(auth(tech.token))
      .send({ ...deviceBody({ name: 'Máy lạnh KTV đăng ký' }), bookingId: arrivedBooking })
      .expect(201);
    const device = created.body as DeviceView;
    expect(device).toMatchObject({ name: 'Máy lạnh KTV đăng ký', model: 'FTKB25UVMV' });
    expect(device.qrToken).not.toBe(device.id);
    expect(
      (await prisma.booking.findUniqueOrThrow({ where: { id: arrivedBooking } })).deviceId,
    ).toBe(device.id);
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: 'profile.device_created',
          entityId: device.id,
          actorId: tech.id,
          actorRole: 'TECHNICIAN',
        },
      }),
    ).not.toBeNull();
    expect(
      await prisma.outboxEvent.findFirst({
        where: { type: 'profile.device_created', aggregateId: device.id },
      }),
    ).not.toBeNull();
    expect(
      await prisma.outboxEvent.findFirst({
        where: { type: 'booking.device_linked', aggregateId: arrivedBooking },
      }),
    ).not.toBeNull();

    // KTV khác có lịch với khách khác thì không sửa được thiết bị này (404).
    const otherProgressBooking = await createBooking(otherCustomer.id, otherTech.id, 'IN_PROGRESS');
    await request(http)
      .put(`${API}/technician/devices/${device.id}`)
      .set(auth(otherTech.token))
      .send({ bookingId: otherProgressBooking, serial: 'HACKED' })
      .expect(404);

    // Chủ máy không bị ảnh hưởng bởi lịch của thợ: sửa được bình thường.
    await request(http)
      .put(`${API}/devices/${device.id}`)
      .set(auth(owner.token))
      .send({ serial: 'SN-OWNER' })
      .expect(200);

    // Lịch IN_PROGRESS của chính KTV: sửa được thiết bị của đúng khách đó.
    const progressBooking = await createBooking(owner.id, tech.id, 'IN_PROGRESS');
    const updated = await request(http)
      .put(`${API}/technician/devices/${device.id}`)
      .set(auth(tech.token))
      .send({ bookingId: progressBooking, serial: 'SN-TECH', model: 'FTKB35' })
      .expect(200);
    expect(updated.body).toMatchObject({ serial: 'SN-TECH', model: 'FTKB35' });
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: 'profile.device_updated',
          entityId: device.id,
          actorId: tech.id,
          actorRole: 'TECHNICIAN',
        },
      }),
    ).not.toBeNull();

    // KTV không được sửa thiết bị của khách khác dù lịch của mình đang IN_PROGRESS.
    const foreignDevice = await createDevice(otherCustomer.token);
    await request(http)
      .put(`${API}/technician/devices/${foreignDevice.id}`)
      .set(auth(tech.token))
      .send({ bookingId: progressBooking, serial: 'SN-WRONG' })
      .expect(404);

    // Client KTV không tự đặt qrToken (zod .strict()).
    await request(http)
      .put(`${API}/technician/devices/${device.id}`)
      .set(auth(tech.token))
      .send({ bookingId: progressBooking, qrToken: 'attacker' })
      .expect(400);
  });
});
