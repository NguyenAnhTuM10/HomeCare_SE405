// E2E với Postgres thật cho BookingTransitionService (HC-18, PR #36): kiểm giao dịch nguyên tử (trạng thái + lịch sử +
// audit + outbox), khóa lạc quan khi đồng thời, rollback, migration dữ liệu cũ và chống IDOR ở repository.
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { bookingStatusChangedSchema, type BookingStatus } from '@homecare/shared';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { BookingQueryService, BookingTransitionService } from '../src/modules/booking';
import { BookingRepository } from '../src/modules/booking/repository/booking.repository';

describe('Booking transitions (real database)', () => {
  let app: INestApplication;
  let db: PrismaService;
  let service: BookingTransitionService;
  let customerId: string;
  let technicianId: string;
  let serviceId: string;
  let bookingSlot = 0;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
    db = app.get(PrismaService);
    service = app.get(BookingTransitionService);
    customerId = (
      await db.user.create({
        data: { email: randomUUID() + '@test.local', fullName: 'Customer', passwordHash: 'unused' },
      })
    ).id;
    technicianId = (
      await db.user.create({
        data: {
          email: randomUUID() + '@test.local',
          fullName: 'Technician',
          passwordHash: 'unused',
          role: 'TECHNICIAN',
        },
      })
    ).id;
    await db.technicianProfile.create({
      data: { userId: technicianId, skills: ['CLEANING'], serviceAreas: [] },
    });
    serviceId = (
      await db.service.create({
        data: {
          code: randomUUID(),
          domain: 'CLEANING',
          title: 'Cleaning',
          description: 'Fixture',
          basePrice: 100000,
          durationMin: 60,
        },
      })
    ).id;
  });
  afterAll(async () => {
    await app?.close();
  });
  const create = (
    status: BookingStatus = 'ASSIGNED',
    startOffsetHours?: number,
    assignedTechnicianId = technicianId,
  ) => {
    const slot = bookingSlot++;
    const scheduledStart = new Date(Date.now() + (startOffsetHours ?? 4 + slot * 4) * 3600000);
    return db.booking.create({
      data: {
        code: randomUUID(),
        customerId,
        technicianId: assignedTechnicianId,
        serviceId,
        status,
        addressSnapshot: {},
        lat: 0,
        lng: 0,
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + 15 * 60000),
        subtotal: 100000,
        total: 100000,
      },
    });
  };
  const counts = (id: string) =>
    Promise.all([
      db.bookingStatusHistory.count({ where: { bookingId: id } }),
      db.auditLog.count({ where: { entityId: id } }),
      db.outboxEvent.count({ where: { aggregateId: id, type: 'booking.status_changed' } }),
    ]);
  // Một lần chuyển hợp lệ phải ghi đúng 1 history + 1 audit + 1 outbox; outbox payload sai dạng (trường lạ) bị schema strict từ chối.
  it('atomically writes one history, audit and strict outbox payload', async () => {
    const b = await create('ASSIGNED', 2);
    expect(
      await service.transition(b.id, 'EN_ROUTE', { kind: 'TECHNICIAN', id: technicianId }, {}),
    ).toMatchObject({ status: 'EN_ROUTE', version: 1 });
    expect(await counts(b.id)).toEqual([1, 1, 1]);
    expect(await db.bookingStatusHistory.findFirst({ where: { bookingId: b.id } })).toMatchObject({
      from: 'ASSIGNED',
      to: 'EN_ROUTE',
      actorId: technicianId,
      actorRole: 'TECHNICIAN',
    });
    const event = await db.outboxEvent.findFirstOrThrow({ where: { aggregateId: b.id } });
    expect(bookingStatusChangedSchema.parse(event.payload)).toEqual({
      bookingId: b.id,
      from: 'ASSIGNED',
      to: 'EN_ROUTE',
      actorId: technicianId,
      actorRole: 'TECHNICIAN',
      version: 1,
      customerId,
      technicianId,
    });
    expect(
      bookingStatusChangedSchema.safeParse({ ...(event.payload as object), extra: true }).success,
    ).toBe(false);
  });
  // Hai request cùng version chạy song song: đúng một thắng, một nhận BOOKING_VERSION_CONFLICT, không ghi trùng (khóa lạc quan).
  it('rejects concurrent writes from the same version', async () => {
    const b = await create('ASSIGNED', 2.25);
    const results = await Promise.allSettled(
      [1, 2].map(() =>
        service.transition(
          b.id,
          'EN_ROUTE',
          { kind: 'TECHNICIAN', id: technicianId },
          { expectedVersion: 0 },
        ),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'BOOKING_VERSION_CONFLICT' });
    expect(await counts(b.id)).toEqual([1, 1, 1]);
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).version).toBe(1);
  });
  // Ca bị từ chối (chuyển không hợp lệ) không được để lại dấu vết nào: 0 history/audit/outbox, version giữ nguyên.
  it('rejected transitions leave no writes', async () => {
    const b = await create();
    await expect(
      service.transition(b.id, 'COMPLETED', { kind: 'SYSTEM' }, { paymentConfirmed: true }),
    ).rejects.toMatchObject({ code: 'BOOKING_INVALID_TRANSITION' });
    expect(await counts(b.id)).toEqual([0, 0, 0]);
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).version).toBe(0);
  });
  // Nếu caller lỗi sau khi service đã ghi (cùng tx), mọi bảng phải rollback cùng nhau.
  it('rolls back every write on caller failure', async () => {
    const b = await create('ASSIGNED', 2.5);
    await expect(
      db.$transaction(async (tx) => {
        await service.transition(
          b.id,
          'EN_ROUTE',
          { kind: 'TECHNICIAN', id: technicianId },
          {},
          tx,
        );
        throw new Error('Caller failed');
      }),
    ).rejects.toThrow('Caller failed');
    expect(await counts(b.id)).toEqual([0, 0, 0]);
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('ASSIGNED');
  });
  // KTV tự báo ARRIVED (GPS yếu) phải được gắn cờ manualArrival trong metadata (TEC-2).
  it('records manual arrival metadata', async () => {
    const b = await create('EN_ROUTE');
    await service.transition(
      b.id,
      'ARRIVED',
      { kind: 'TECHNICIAN', id: technicianId },
      { manualArrival: true },
    );
    expect(
      (await db.bookingStatusHistory.findFirstOrThrow({ where: { bookingId: b.id } })).metadata,
    ).toMatchObject({ manualArrival: true });
    expect(
      (await db.auditLog.findFirstOrThrow({ where: { entityId: b.id } })).metadata,
    ).toMatchObject({ manualArrival: true });
  });
  it('clears assignment, assigns target and persists cancellation', async () => {
    const b = await create();
    expect(
      await service.transition(
        b.id,
        'PENDING_DISPATCH',
        { kind: 'TECHNICIAN', id: technicianId },
        { reason: 'Unavailable' },
      ),
    ).toMatchObject({ technicianId: null });
    expect(
      await service.transition(
        b.id,
        'ASSIGNED',
        { kind: 'ADMIN', id: customerId },
        { technicianId, dispatchSuspended: false, reason: 'Availability confirmed by phone' },
      ),
    ).toMatchObject({ technicianId });
    expect(
      await service.transition(
        b.id,
        'CANCELLED',
        { kind: 'CUSTOMER', id: customerId },
        { cancelReasonCode: 'CUSTOMER_CHANGED_MIND' },
      ),
    ).toMatchObject({ cancelReasonCode: 'CUSTOMER_CHANGED_MIND', version: 3 });
  });
  // COMPLETED do SYSTEM: paymentStatus thành PAID, history ghi actorId null + actorRole SYSTEM.
  it('sets PAID on system completion', async () => {
    const b = await create('WORK_DONE');
    expect(
      await service.transition(b.id, 'COMPLETED', { kind: 'SYSTEM' }, { paymentConfirmed: true }),
    ).toMatchObject({ paymentStatus: 'PAID' });
    expect(await db.bookingStatusHistory.findFirst({ where: { bookingId: b.id } })).toMatchObject({
      actorRole: 'SYSTEM',
      actorId: null,
    });
  });
  // Kiểm migration 20261205100000 trên bảng đã có dữ liệu: 4 trạng thái cũ ánh xạ đúng, cột mới có giá trị mặc định.
  it('maps all legacy statuses and defaults on populated tables', async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('schema', 'hc18_migration_fixture');
    try {
      const initSql = readFileSync(
        resolve(__dirname, '../prisma/migrations/20261113130929_init/migration.sql'),
        'utf8',
      );
      await db.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe('CREATE SCHEMA hc18_migration_fixture');
          await tx.$executeRawUnsafe('SET LOCAL search_path TO hc18_migration_fixture');
          // Use the complete baseline so later migrations can reference any module's tables.
          for (const statement of initSql
            .split(';')
            .map((sql) => sql.trim())
            .filter(Boolean)) {
            await tx.$executeRawUnsafe(statement);
          }
          const legacyCustomerId = randomUUID();
          const legacyServiceId = randomUUID();
          await tx.$executeRaw`
          INSERT INTO users (id, password_hash, full_name, updated_at)
          VALUES (${legacyCustomerId}::uuid, 'unused', 'Legacy customer', CURRENT_TIMESTAMP)
        `;
          await tx.$executeRaw`
          INSERT INTO services (id, code, domain, title, description, base_price, duration_min, updated_at)
          VALUES (${legacyServiceId}::uuid, 'legacy-service', 'CLEANING', 'Cleaning', 'Fixture', 100000, 60, CURRENT_TIMESTAMP)
        `;
          await tx.$executeRaw`
          INSERT INTO bookings (id, code, customer_id, service_id, address_snapshot, lat, lng,
            scheduled_start, scheduled_end, status, payment_method, subtotal, total, updated_at)
          SELECT gen_random_uuid(), 'legacy-' || ordinal, ${legacyCustomerId}::uuid,
            ${legacyServiceId}::uuid, '{}'::jsonb, 0, 0, CURRENT_TIMESTAMP,
            CURRENT_TIMESTAMP + INTERVAL '1 hour', status, 'CASH', 100000, 100000, CURRENT_TIMESTAMP
          FROM unnest(enum_range(NULL::"BookingStatus")) WITH ORDINALITY AS legacy(status, ordinal)
        `;
          await tx.$executeRaw`
          INSERT INTO booking_status_history (id, booking_id, "from", "to", actor_role, reason)
          SELECT gen_random_uuid(), id, status, status, 'CUSTOMER', code FROM bookings
        `;
          await tx.$executeRaw`
          INSERT INTO booking_status_history (id, booking_id, "from", "to", reason)
          SELECT gen_random_uuid(), id, NULL, 'PAID', 'legacy-null' FROM bookings WHERE code = 'legacy-1'
        `;
        },
        { timeout: 15000 },
      );
      const options = {
        cwd: resolve(__dirname, '..'),
        env: { ...process.env, DATABASE_URL: url.toString() },
        stdio: 'pipe' as const,
      };
      execSync('pnpm exec prisma migrate resolve --applied 20261113130929_init', options);
      const output = execSync('pnpm exec prisma migrate deploy', options).toString();
      expect(output).toContain('20261205100000_booking_state_machine');
      expect(output).toContain('All migrations have been successfully applied');
      await db.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe('SET LOCAL search_path TO hc18_migration_fixture');
          const rows = await tx.$queryRawUnsafe<Array<{ status: string; payment_status: string }>>(
            'SELECT status::text, payment_status::text FROM bookings ORDER BY code',
          );
          const expected = [
            'PENDING_DISPATCH',
            'PENDING_DISPATCH',
            'PENDING_DISPATCH',
            'ASSIGNED',
            'EN_ROUTE',
            'IN_PROGRESS',
            'COMPLETED',
            'CANCELLED',
            'CANCELLED',
          ];
          expect(rows.map((r) => r.status)).toEqual(expected);
          expect(rows.every((r) => r.payment_status === 'UNPAID')).toBe(true);
          const history = await tx.$queryRawUnsafe<Array<{ from: string | null; to: string }>>(
            'SELECT "from"::text,"to"::text FROM booking_status_history ORDER BY reason',
          );
          expect(history.slice(0, 9).map((r) => r.from)).toEqual(expected);
          expect(history.slice(0, 9).map((r) => r.to)).toEqual(expected);
          expect(history[9]).toEqual({ from: null, to: 'PENDING_DISPATCH' });
          await tx.$executeRaw`
            INSERT INTO bookings (id, code, customer_id, service_id, address_snapshot, lat, lng,
              scheduled_start, scheduled_end, subtotal, total, updated_at)
            SELECT gen_random_uuid(), 'default-check', customer_id, service_id, address_snapshot, lat, lng,
              scheduled_start, scheduled_end, subtotal, total, CURRENT_TIMESTAMP
            FROM bookings WHERE code = 'legacy-1'
          `;
          expect(
            await tx.$queryRawUnsafe(
              "SELECT status::text, payment_method, preferred_technician_id, device_id, cancel_reason_code FROM bookings WHERE code = 'default-check'",
            ),
          ).toEqual([
            {
              status: 'PENDING_DISPATCH',
              payment_method: null,
              preferred_technician_id: null,
              device_id: null,
              cancel_reason_code: null,
            },
          ]);
        },
        { timeout: 15000 },
      );
    } finally {
      await db.$executeRawUnsafe('DROP SCHEMA IF EXISTS hc18_migration_fixture CASCADE');
    }
  }, 60000);

  // IDOR: id đúng nhưng khách khác phải nhận null (controller sẽ trả 404, không lộ sự tồn tại).
  it('findOwnedById returns the booking only for its customer', async () => {
    const repo = app.get(BookingRepository);
    const owner = await db.user.create({
      data: { email: randomUUID() + '@test.local', fullName: 'Owner', passwordHash: 'unused' },
    });
    const b = await db.booking.create({
      data: {
        code: randomUUID(),
        customerId: owner.id,
        serviceId,
        status: 'PENDING_DISPATCH',
        addressSnapshot: {},
        lat: 0,
        lng: 0,
        scheduledStart: new Date(Date.now() + 7200000),
        scheduledEnd: new Date(Date.now() + 10800000),
        subtotal: 100000,
        total: 100000,
      },
    });
    expect((await repo.findOwnedById(b.id, owner.id))?.id).toBe(b.id);
    expect(await repo.findOwnedById(b.id, randomUUID())).toBeNull();
  });

  // Hàm đọc cho module khác (HC-35): đọc ngữ cảnh có khóa dòng rồi chuyển trạng thái trong CÙNG transaction.
  it('getWorkflowContext reads a locked context inside the caller transaction', async () => {
    const query = app.get(BookingQueryService);
    const isolatedTechnicianId = (
      await db.user.create({
        data: {
          email: randomUUID() + '@test.local',
          fullName: 'Isolated technician',
          passwordHash: 'unused',
          role: 'TECHNICIAN',
        },
      })
    ).id;
    await db.technicianProfile.create({
      data: { userId: isolatedTechnicianId, skills: ['CLEANING'], serviceAreas: [] },
    });
    const b = await create('ASSIGNED', 2, isolatedTechnicianId);
    const result = await db.$transaction(async (tx) => {
      const ctx = await query.getWorkflowContext(b.id, tx);
      expect(ctx).toMatchObject({
        bookingId: b.id,
        status: 'ASSIGNED',
        technicianId: isolatedTechnicianId,
        customerId,
        version: 0,
        serviceDomain: 'CLEANING',
      });
      return service.transition(
        b.id,
        'EN_ROUTE',
        { kind: 'TECHNICIAN', id: isolatedTechnicianId },
        {},
        tx,
      );
    });
    expect(result.status).toBe('EN_ROUTE');
    await expect(
      db.$transaction((tx) => query.getWorkflowContext(randomUUID(), tx)),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
