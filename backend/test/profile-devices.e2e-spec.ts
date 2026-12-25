import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse, DeviceView, ReminderView } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { ProfileService } from '../src/modules/profile';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const deviceBody = (overrides: Record<string, unknown> = {}) => ({
  name: 'Máy lạnh phòng khách',
  type: 'Máy lạnh',
  brand: 'Daikin',
  room: 'Phòng khách',
  warrantyUntil: '2027-06-30',
  ...overrides,
});

const reminderBody = (deviceId: string | undefined, overrides: Record<string, unknown> = {}) => ({
  ...(deviceId ? { deviceId } : {}),
  title: 'Vệ sinh lưới lọc máy lạnh',
  type: 'Vệ sinh định kỳ',
  domain: 'CLEANING',
  dueDate: '2020-01-01',
  note: 'Quá hạn để kiểm tra isOverdue',
  ...overrides,
});

describe('Profile devices & reminders (e2e, HC-23)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const registerCustomer = async (fullName = 'Khách Thiết Bị') => {
    const email = `devices-${unique()}@example.com`;
    const response = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName, email, password: PASSWORD })
      .expect(201);
    const body = response.body as AuthResponse;
    return { id: body.user.id, email, token: body.accessToken };
  };

  const createTechnicianToken = async () => {
    const user = await prisma.user.create({
      data: {
        email: `devices-tech-${unique()}@homecare.test`,
        fullName: 'Kỹ thuật viên thiết bị',
        role: 'TECHNICIAN',
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
        technicianProfile: { create: {} },
      },
    });
    return app.get(TokenService).signAccessToken({ id: user.id, role: 'TECHNICIAN' }, randomUUID());
  };

  const createDevice = async (token: string, overrides: Record<string, unknown> = {}) => {
    const response = await request(http)
      .post(`${API}/devices`)
      .set(auth(token))
      .send(deviceBody(overrides))
      .expect(201);
    return response.body as DeviceView;
  };

  // Booking tối thiểu để kiểm tra quyền sở hữu khi đặt lịch từ nhắc việc.
  const createOwnedBooking = async (customerId: string) => {
    const suffix = unique();
    const service = await prisma.service.create({
      data: {
        code: `svc-${suffix}`,
        domain: 'APPLIANCE',
        title: 'Bảo trì thiết bị',
        description: '',
        basePrice: 200_000,
        durationMin: 60,
      },
    });
    const scheduledStart = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const booking = await prisma.booking.create({
      data: {
        code: `BK-${suffix}`,
        customerId,
        serviceId: service.id,
        addressSnapshot: {
          label: 'Nhà',
          line1: '1 Đường Test',
          district: 'Quận 1',
          city: 'TP.HCM',
        },
        lat: 10.7769,
        lng: 106.7009,
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + 60 * 60 * 1000),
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

    for (const type of [
      {
        type: 'Máy lạnh',
        domain: 'CLEANING' as const,
        cycleDays: 90,
        serviceCode: 'cleaning-aircon',
      },
      {
        type: 'Tủ lạnh',
        domain: 'APPLIANCE' as const,
        cycleDays: 180,
        serviceCode: 'appliance-fridge',
      },
    ]) {
      await prisma.deviceType.upsert({ where: { type: type.type }, update: type, create: type });
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('chặn ẩn danh (401) và sai vai trò (403) trên /devices, /reminders', async () => {
    await request(http).get(`${API}/devices`).expect(401);
    await request(http).get(`${API}/reminders`).expect(401);

    const technicianToken = await createTechnicianToken();
    const device403 = await request(http)
      .get(`${API}/devices`)
      .set(auth(technicianToken))
      .expect(403);
    expect(device403.body.code).toBe('FORBIDDEN');
    const reminder403 = await request(http)
      .get(`${API}/reminders`)
      .set(auth(technicianToken))
      .expect(403);
    expect(reminder403.body.code).toBe('FORBIDDEN');
  });

  it('server tự tính sức khỏe: client gửi health/status/energy bị từ chối (zod .strict)', async () => {
    const customer = await registerCustomer();

    for (const extra of [{ health: 1 }, { status: 'Lỗi cảm biến' }, { energy: 'Cao' }]) {
      const res = await request(http)
        .post(`${API}/devices`)
        .set(auth(customer.token))
        .send({ ...deviceBody(), ...extra })
        .expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    }

    const created = await createDevice(customer.token);
    expect(created).toMatchObject({
      name: 'Máy lạnh phòng khách',
      type: 'Máy lạnh',
      brand: 'Daikin',
      room: 'Phòng khách',
      health: 100,
      status: 'Hoạt động tốt',
      tone: 'emerald',
      energy: 'Ổn định',
      cycleDays: 90,
      lastService: 'Chưa có',
      warranty: '2027-06-30',
    });
    expect(created.nextService).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const list = await request(http).get(`${API}/devices`).set(auth(customer.token)).expect(200);
    expect(list.body).toMatchObject([{ id: created.id, health: 100 }]);

    const updateRejected = await request(http)
      .put(`${API}/devices/${created.id}`)
      .set(auth(customer.token))
      .send({ health: 12 })
      .expect(400);
    expect(updateRejected.body.code).toBe('VALIDATION_FAILED');
  });

  it('chuẩn hoá loại thiết bị: "Tủ lạnh Samsung" không bị nhận thành máy lạnh', async () => {
    const customer = await registerCustomer();
    const device = await createDevice(customer.token, {
      name: 'Tủ lạnh Samsung',
      type: 'Tủ lạnh',
      brand: 'Samsung',
      room: 'Bếp',
      warrantyUntil: undefined,
    });

    expect(device).toMatchObject({ type: 'Tủ lạnh', cycleDays: 180, warranty: 'Chưa cập nhật' });
    const row = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(row.type).toBe('Tủ lạnh');
  });

  it('chỉ đọc/sửa thiết bị của chính mình (IDOR trả 404)', async () => {
    const owner = await registerCustomer();
    const intruder = await registerCustomer();
    const device = await createDevice(owner.token);

    const otherList = await request(http)
      .get(`${API}/devices`)
      .set(auth(intruder.token))
      .expect(200);
    expect(otherList.body).toEqual([]);

    const notFound = await request(http)
      .put(`${API}/devices/${device.id}`)
      .set(auth(intruder.token))
      .send({ name: 'Chiếm đoạt' })
      .expect(404);
    expect(notFound.body.code).toBe('NOT_FOUND');

    const reminderWithForeignDevice = await request(http)
      .post(`${API}/reminders`)
      .set(auth(intruder.token))
      .send(reminderBody(device.id))
      .expect(404);
    expect(reminderWithForeignDevice.body.code).toBe('NOT_FOUND');
  });

  it('PATCH /reminders chuyển trạng thái + lịch sử + audit + outbox trong một transaction', async () => {
    const customer = await registerCustomer();
    const device = await createDevice(customer.token, {
      name: 'Tủ lạnh Samsung',
      type: 'Tủ lạnh',
      brand: 'Samsung',
      room: 'Bếp',
    });
    // Đẩy mốc bảo trì về 183 ngày trước (chu kỳ 180) để kiểm tra sức khỏe tính lại sau khi hoàn tất.
    await prisma.device.update({
      where: { id: device.id },
      data: { lastServicedAt: new Date(Date.now() - 183 * 24 * 60 * 60 * 1000), healthScore: 44 },
    });

    const created = await request(http)
      .post(`${API}/reminders`)
      .set(auth(customer.token))
      .send(reminderBody(device.id, { title: 'Bảo trì tủ lạnh', domain: 'APPLIANCE' }))
      .expect(201);
    const reminder = created.body as ReminderView;
    expect(reminder).toMatchObject({
      deviceId: device.id,
      deviceName: 'Tủ lạnh Samsung',
      title: 'Bảo trì tủ lạnh',
      status: 'pending',
      isOverdue: true,
      completedAt: null,
    });

    const done = await request(http)
      .patch(`${API}/reminders/${reminder.id}`)
      .set(auth(customer.token))
      .send({ status: 'done' })
      .expect(200);
    const completed = done.body as ReminderView;
    expect(completed.status).toBe('done');
    expect(completed.isOverdue).toBe(false);
    expect(completed.completedAt).not.toBeNull();

    const [history, audit, event, maintenance, deviceRow] = await Promise.all([
      prisma.reminderHistory.findMany({ where: { reminderId: reminder.id } }),
      prisma.auditLog.findFirst({
        where: { action: 'profile.reminder_status_changed', entityId: reminder.id },
      }),
      prisma.outboxEvent.findFirst({
        where: { type: 'profile.reminder_status_changed', aggregateId: reminder.id },
      }),
      prisma.deviceMaintenance.findFirst({
        where: { deviceId: device.id, reminderId: reminder.id },
      }),
      prisma.device.findUniqueOrThrow({ where: { id: device.id } }),
    ]);
    expect(history).toMatchObject([{ from: 'PENDING', to: 'DONE' }]);
    expect(audit).not.toBeNull();
    expect(event?.payload).toMatchObject({ reminderId: reminder.id, from: 'PENDING', to: 'DONE' });
    expect(maintenance).not.toBeNull();
    expect(deviceRow.healthScore).toBe(100);
    expect(deviceRow.lastServicedAt).not.toBeNull();

    const again = await request(http)
      .patch(`${API}/reminders/${reminder.id}`)
      .set(auth(customer.token))
      .send({ status: 'done' })
      .expect(409);
    expect(again.body.code).toBe('PROFILE_REMINDER_STATUS_INVALID');
  });

  it('lịch hoàn tất gắn thiết bị ghi đúng một lần bảo trì dù giao lại sự kiện', async () => {
    const customer = await registerCustomer();
    const device = await createDevice(customer.token);
    const bookingId = await createOwnedBooking(customer.id);
    await prisma.booking.update({
      where: { id: bookingId },
      data: { status: 'COMPLETED', deviceId: device.id },
    });
    // Nhắc theo chu kỳ của hệ thống phải đóng theo; nhắc khách tự tạo có thể là việc khác nên giữ.
    const base = {
      userId: customer.id,
      deviceId: device.id,
      domain: 'CLEANING' as const,
      dueDate: new Date('2026-01-01'),
    };
    const auto = await prisma.maintenanceReminder.create({
      data: { ...base, title: 'Tự động', sourceKey: `auto:${device.id}:2026-01-01` },
    });
    const own = await prisma.maintenanceReminder.create({ data: { ...base, title: 'Tự tạo' } });
    const profile = app.get(ProfileService);

    await profile.recordBookingMaintenance(bookingId, customer.id);
    await profile.recordBookingMaintenance(bookingId, customer.id);

    await expect(prisma.deviceMaintenance.count({ where: { bookingId } })).resolves.toBe(1);
    await expect(
      prisma.outboxEvent.count({
        where: { type: 'profile.device_maintenance_recorded', aggregateId: device.id },
      }),
    ).resolves.toBe(1);
    await expect(
      prisma.maintenanceReminder.findUniqueOrThrow({
        where: { id: auto.id },
        include: { history: true },
      }),
    ).resolves.toMatchObject({ status: 'DONE', bookingId, history: [{ to: 'DONE' }] });
    await expect(
      prisma.maintenanceReminder.findUniqueOrThrow({ where: { id: own.id } }),
    ).resolves.toMatchObject({ status: 'PENDING' });
  });

  it('đặt lịch từ nhắc việc cần bookingId; nhắc đã đặt lịch không báo quá hạn', async () => {
    const customer = await registerCustomer();
    const device = await createDevice(customer.token);
    const created = (
      await request(http)
        .post(`${API}/reminders`)
        .set(auth(customer.token))
        .send(reminderBody(device.id))
        .expect(201)
    ).body as ReminderView;

    const missingBooking = await request(http)
      .patch(`${API}/reminders/${created.id}`)
      .set(auth(customer.token))
      .send({ status: 'scheduled' })
      .expect(400);
    expect(missingBooking.body.code).toBe('VALIDATION_FAILED');

    const intruder = await registerCustomer();
    const foreignBookingId = await createOwnedBooking(intruder.id);
    const foreign = await request(http)
      .patch(`${API}/reminders/${created.id}`)
      .set(auth(customer.token))
      .send({ status: 'scheduled', bookingId: foreignBookingId })
      .expect(404);
    expect(foreign.body.code).toBe('NOT_FOUND');

    const bookingId = await createOwnedBooking(customer.id);
    const scheduled = await request(http)
      .patch(`${API}/reminders/${created.id}`)
      .set(auth(customer.token))
      .send({ status: 'scheduled', bookingId })
      .expect(200);
    expect(scheduled.body).toMatchObject({
      status: 'scheduled',
      bookingId,
      isOverdue: false,
      completedAt: null,
    });

    const done = await request(http)
      .patch(`${API}/reminders/${created.id}`)
      .set(auth(customer.token))
      .send({ status: 'done' })
      .expect(200);
    expect(done.body).toMatchObject({ status: 'done', bookingId, isOverdue: false });
  });

  it('từ chối trường lạ và trạng thái lạ trên nhắc việc', async () => {
    const customer = await registerCustomer();
    const device = await createDevice(customer.token);

    const unknown = await request(http)
      .post(`${API}/reminders`)
      .set(auth(customer.token))
      .send({ ...reminderBody(device.id), status: 'done' })
      .expect(400);
    expect(unknown.body.code).toBe('VALIDATION_FAILED');

    const created = (
      await request(http)
        .post(`${API}/reminders`)
        .set(auth(customer.token))
        .send(reminderBody(device.id))
        .expect(201)
    ).body as ReminderView;

    const badStatus = await request(http)
      .patch(`${API}/reminders/${created.id}`)
      .set(auth(customer.token))
      .send({ status: 'pending' })
      .expect(400);
    expect(badStatus.body.code).toBe('VALIDATION_FAILED');
  });
});
