/**
 * Layer kiểm thử e2e (HC-33 vòng 1, PR nhánh feat/booking-overlap-query).
 * Mô phỏng HC-31 gọi BookingQueryService qua cổng booking với Nest và Postgres thật.
 */
import { randomUUID } from 'node:crypto';
import type { BookingStatus } from '@homecare/shared';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { BookingQueryService } from '../src/modules/booking';

describe('Booking overlap query (real database)', () => {
  const tag = `hc33-${randomUUID()}`;
  const queryStart = new Date('2026-12-10T09:00:00Z');
  const queryEnd = new Date('2026-12-10T10:00:00Z');
  const basePrice = 100_000;
  let app: INestApplication;
  let db: PrismaService;
  let bookings: BookingQueryService;
  let customerId: string;
  let serviceId: string;

  // Tạo khách và dịch vụ có mã riêng để suite dùng được với DB test chưa seed.
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    db = app.get(PrismaService);
    bookings = app.get(BookingQueryService);

    const customer = await db.user.create({
      data: { email: `${tag}@test.local`, fullName: 'Khách kiểm thử', passwordHash: 'unused' },
    });
    customerId = customer.id;
    const service = await db.service.create({
      data: {
        code: tag,
        domain: 'CLEANING',
        title: 'Dọn dẹp kiểm thử',
        description: 'Dịch vụ kiểm thử trùng lịch',
        basePrice,
        durationMin: 60,
      },
    });
    serviceId = service.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  // Mỗi ca có KTV riêng để truy vấn không đọc trúng booking của ca trước.
  async function createTechnician(): Promise<string> {
    const technician = await db.user.create({
      data: {
        email: `${tag}-${randomUUID()}@test.local`,
        fullName: 'Kỹ thuật viên kiểm thử',
        passwordHash: 'unused',
        role: 'TECHNICIAN',
        technicianProfile: { create: {} },
      },
    });
    return technician.id;
  }

  // Ghi trực tiếp fixture để kiểm riêng điều kiện đọc, độc lập với luồng điều phối và thanh toán.
  function createBooking(
    technicianId: string,
    status: BookingStatus,
    scheduledStart = queryStart,
    scheduledEnd = queryEnd,
  ) {
    return db.booking.create({
      data: {
        code: `${tag}-${randomUUID()}`,
        customerId,
        technicianId,
        serviceId,
        status,
        scheduledStart,
        scheduledEnd,
        addressSnapshot: {},
        lat: 0,
        lng: 0,
        subtotal: basePrice,
        total: basePrice,
      },
    });
  }

  // BKG-4: giao nhau một phần cũng giữ lịch ở cả năm trạng thái từ ASSIGNED đến WORK_DONE.
  it.each(['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'WORK_DONE'] as const)(
    'returns the technician when a %s booking overlaps',
    async (status) => {
      const technicianId = await createTechnician();
      await createBooking(
        technicianId,
        status,
        new Date('2026-12-10T08:30:00Z'),
        new Date('2026-12-10T09:30:00Z'),
      );

      await expect(
        bookings.findTechnicianIdsWithOverlappingBookings([technicianId], queryStart, queryEnd),
      ).resolves.toEqual([technicianId]);
    },
  );

  // Hai lịch chỉ chạm giờ được phép nối tiếp ở cả hai đầu của khoảng nửa mở.
  it.each([
    ['ends at the requested start', new Date('2026-12-10T08:00:00Z'), queryStart],
    ['starts at the requested end', queryEnd, new Date('2026-12-10T11:00:00Z')],
  ] as const)('ignores an assigned booking that %s', async (_edge, start, end) => {
    const technicianId = await createTechnician();
    await createBooking(technicianId, 'ASSIGNED', start, end);

    await expect(
      bookings.findTechnicianIdsWithOverlappingBookings([technicianId], queryStart, queryEnd),
    ).resolves.toEqual([]);
  });

  // Dù fixture có technicianId và trùng giờ, lịch đang chờ hoặc đã đóng vẫn không giữ chỗ.
  it.each(['PENDING_DISPATCH', 'COMPLETED', 'CANCELLED'] as const)(
    'ignores an overlapping %s booking',
    async (status) => {
      const technicianId = await createTechnician();
      await createBooking(technicianId, status);

      await expect(
        bookings.findTechnicianIdsWithOverlappingBookings([technicianId], queryStart, queryEnd),
      ).resolves.toEqual([]);
    },
  );

  // HC-31 chỉ trừ năng lực của tập ứng viên đã truyền vào, kể cả khi KTV khác đang bận.
  it('ignores busy technicians outside the candidate list', async () => {
    const candidateId = await createTechnician();
    const otherTechnicianId = await createTechnician();
    await createBooking(candidateId, 'ASSIGNED');
    await createBooking(otherTechnicianId, 'ASSIGNED');

    await expect(
      bookings.findTechnicianIdsWithOverlappingBookings([candidateId], queryStart, queryEnd),
    ).resolves.toEqual([candidateId]);
  });
});
