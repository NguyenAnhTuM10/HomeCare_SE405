import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { ReminderView } from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { MaintenanceReminderService } from '../src/modules/profile';

const API = '/api/v1';
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

describe('Maintenance reminder worker job (e2e, HC-70)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let job: MaintenanceReminderService;
  let customer: { id: string; token: string };
  let otherCustomer: { id: string; token: string };
  let dueAircon: { id: string; name: string };
  let dueFridge: { id: string; name: string };
  let freshFridge: { id: string; name: string };
  let deviceWithOpenReminder: { id: string; name: string };

  const seedCustomer = async (fullName: string) => {
    const { id } = await prisma.user.create({
      data: {
        email: `hc70-${randomUUID()}@homecare.test`,
        fullName,
        role: 'CUSTOMER',
        passwordHash: 'not-used',
      },
    });
    const token = await app
      .get(TokenService)
      .signAccessToken({ id, role: 'CUSTOMER' }, randomUUID());
    return { id, token };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    job = app.get(MaintenanceReminderService);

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

    customer = await seedCustomer('Khách Nhắc Bảo Trì');
    otherCustomer = await seedCustomer('Khách Khác');

    const makeDevice = async (
      userId: string,
      name: string,
      type: string,
      daysSinceService: number,
    ) => {
      const row = await prisma.device.create({
        data: {
          userId,
          name,
          type,
          brand: 'Test',
          room: 'Phòng khách',
          createdAt: daysAgo(daysSinceService + 30),
          lastServicedAt: daysAgo(daysSinceService),
        },
      });
      return { id: row.id, name: row.name };
    };

    dueAircon = await makeDevice(customer.id, 'Máy lạnh phòng ngủ', 'Máy lạnh', 100);
    dueFridge = await makeDevice(customer.id, 'Tủ lạnh bếp', 'Tủ lạnh', 200);
    freshFridge = await makeDevice(customer.id, 'Tủ lạnh mới', 'Tủ lạnh', 20);
    deviceWithOpenReminder = await makeDevice(customer.id, 'Máy lạnh có nhắc sẵn', 'Máy lạnh', 120);
    await prisma.maintenanceReminder.create({
      data: {
        userId: customer.id,
        deviceId: deviceWithOpenReminder.id,
        title: 'Khách tự nhắc',
        type: 'Bảo trì',
        domain: 'CLEANING',
        dueDate: daysAgo(5),
        status: 'PENDING',
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  it('creates reminders only for due devices by their type cycle and is idempotent on rerun', async () => {
    // Job quét mọi thiết bị trong DB, kể cả thiết bị quá hạn do file e2e khác để lại. Vì vậy đối chiếu số job
    // báo với số nhắc tự động thật sự tăng thêm, còn đúng 2 nhắc thì kiểm trên bốn thiết bị của bài này.
    const autoReminders = { sourceKey: { not: null } };
    const before = await prisma.maintenanceReminder.count({ where: autoReminders });
    const first = await job.runDueReminders();
    expect(first.created).toBe(
      (await prisma.maintenanceReminder.count({ where: autoReminders })) - before,
    );

    const reminders = await prisma.maintenanceReminder.findMany({
      where: {
        deviceId: { in: [dueAircon.id, dueFridge.id, freshFridge.id, deviceWithOpenReminder.id] },
      },
      include: { history: true },
    });
    expect(
      reminders
        .filter((row) => row.sourceKey !== null)
        .map((row) => row.deviceId)
        .sort(),
    ).toEqual([dueAircon.id, dueFridge.id].sort());
    const airconReminder = reminders.find((row) => row.deviceId === dueAircon.id && row.sourceKey);
    const fridgeReminder = reminders.find((row) => row.deviceId === dueFridge.id && row.sourceKey);
    expect(airconReminder).toMatchObject({
      title: `Bảo trì ${dueAircon.name}`,
      type: 'Bảo trì',
      domain: 'CLEANING',
      status: 'PENDING',
      note: 'Tự động theo chu kỳ 90 ngày',
    });
    expect(airconReminder?.sourceKey).toMatch(
      new RegExp(`^auto:${dueAircon.id}:\\d{4}-\\d{2}-\\d{2}$`),
    );
    expect(fridgeReminder).toMatchObject({
      domain: 'APPLIANCE',
      note: 'Tự động theo chu kỳ 180 ngày',
    });
    expect(reminders.filter((row) => row.deviceId === freshFridge.id)).toHaveLength(0);
    // Thiết bị đã có nhắc đang mở: giữ nguyên nhắc khách, không tạo thêm nhắc tự động.
    expect(reminders.filter((row) => row.deviceId === deviceWithOpenReminder.id)).toHaveLength(1);
    expect(airconReminder?.history).toEqual([
      expect.objectContaining({
        from: null,
        to: 'PENDING',
        note: 'Tạo tự động theo chu kỳ bảo trì',
      }),
    ]);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'profile.maintenance_reminder_created', entityId: airconReminder!.id },
    });
    expect(audit?.metadata).toMatchObject({
      deviceId: dueAircon.id,
      deviceName: dueAircon.name,
      reminderId: airconReminder!.id,
      cycleDays: 90,
      overdueDays: 10,
    });
    expect(audit?.actorId).toBeNull();

    const outbox = await prisma.outboxEvent.findFirst({
      where: { type: 'device.maintenance_due', aggregateId: airconReminder!.id },
    });
    expect(outbox?.payload).toMatchObject({
      userId: customer.id,
      deviceId: dueAircon.id,
      deviceName: dueAircon.name,
      reminderId: airconReminder!.id,
      cycleDays: 90,
    });

    const second = await job.runDueReminders();
    expect(second.created).toBe(0);
    expect(
      await prisma.maintenanceReminder.count({
        where: { deviceId: dueAircon.id, sourceKey: { not: null } },
      }),
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { type: 'device.maintenance_due', aggregateId: airconReminder!.id },
      }),
    ).toBe(1);

    // Chỉ chủ thiết bị thấy nhắc tự động qua API; khách khác không thấy (IDOR).
    await request(http).get(`${API}/reminders`).expect(401);
    const mine = await request(http).get(`${API}/reminders`).set(auth(customer.token)).expect(200);
    const mineItems = mine.body as ReminderView[];
    expect(mineItems.map((item) => item.id)).toContain(airconReminder!.id);
    expect(mineItems.map((item) => item.id)).toContain(fridgeReminder!.id);
    const others = await request(http)
      .get(`${API}/reminders`)
      .set(auth(otherCustomer.token))
      .expect(200);
    expect(others.body).toEqual([]);
  });
});
