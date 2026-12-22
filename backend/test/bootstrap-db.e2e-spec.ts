import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AuthResponse } from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { bootstrapDatabase } from '../src/common/bootstrap/bootstrap-database';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { services } from '../src/common/bootstrap/catalog-data';

const API = '/api/v1';

describe('db bootstrap (e2e, HC-114)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  const email = `bootstrap-${randomUUID()}@homecare.test`;
  const password = 'BootstrapPass123';
  const input = {
    adminEmail: email,
    adminPassword: password,
    adminName: 'Admin Bootstrap',
    nodeEnv: 'production',
  };

  const snapshot = async () => {
    const [
      users,
      servicesCount,
      addOns,
      urgencies,
      rooms,
      settings,
      deviceTypes,
      templates,
      templateItems,
      audits,
      bookings,
      payments,
      vouchers,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.service.count(),
      prisma.addOn.count(),
      prisma.repairUrgency.count(),
      prisma.repairRoom.count(),
      prisma.catalogSetting.count(),
      prisma.deviceType.count(),
      prisma.checklistTemplate.count(),
      prisma.checklistTemplateItem.count(),
      prisma.auditLog.count(),
      prisma.booking.count(),
      prisma.payment.count(),
      prisma.voucher.count(),
    ]);
    return {
      users,
      servicesCount,
      addOns,
      urgencies,
      rooms,
      settings,
      deviceTypes,
      templates,
      templateItems,
      audits,
      bookings,
      payments,
      vouchers,
    };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates the first admin + real service catalog and is idempotent on rerun (AC1)', async () => {
    const before = await snapshot();
    const first = await bootstrapDatabase(prisma, input);
    expect(first.adminCreated).toBe(true);
    expect(first.services).toBe(services.length);
    const afterFirst = await snapshot();
    // Các suite khác có thể đã tạo dữ liệu trong DB test dùng chung: chỉ so sánh phần bootstrap thêm.
    expect(afterFirst.users).toBe(before.users + 1);
    expect(afterFirst.servicesCount).toBeGreaterThanOrEqual(services.length);
    expect(afterFirst.bookings).toBe(before.bookings);
    expect(afterFirst.payments).toBe(before.payments);
    expect(afterFirst.vouchers).toBe(before.vouchers);
    expect(afterFirst.audits).toBe(before.audits + 1);

    const admin = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(admin.role).toBe('ADMIN');
    expect(await argon2.verify(admin.passwordHash, password)).toBe(true);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'identity.admin_bootstrapped', entityId: admin.id },
    });
    expect(audit).not.toBeNull();

    const second = await bootstrapDatabase(prisma, input);
    expect(second.adminCreated).toBe(false);
    const afterSecond = await snapshot();
    expect(afterSecond).toEqual(afterFirst);
  });

  it('lets the created admin log in on the web admin console (AC2)', async () => {
    const response = await request(http)
      .post(`${API}/auth/login`)
      .send({ identifier: email, password })
      .expect(200);
    const body = response.body as AuthResponse;
    expect(body.user.role).toBe('ADMIN');
    expect(body.user.email).toBe(email);
    expect(body.accessToken).toEqual(expect.any(String));
  });
});
