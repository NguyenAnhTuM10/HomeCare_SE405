import { BookingQueryService } from '../booking';
import { UserDirectoryService } from '../identity';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { TechnicianBookingStatus, TechnicianJob, TechnicianJobsQuery } from '@homecare/shared';
import type { BookingStatus } from '../../generated/prisma/enums';
import { AppException } from '../../common/http/app.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { TechnicianOverview } from '@homecare/shared';

const activeStatuses = ['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'WORK_DONE'] as const;

@Injectable()
export class TechnicianService implements OnModuleInit {
  private readonly availableBookingStatuses = new Set<TechnicianBookingStatus>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingQueryService,
    private readonly users: UserDirectoryService,
  ) {}

  async onModuleInit(): Promise<void> {
    // HC-18 expands the PG enum. Cache its labels once during startup while this PR can deploy
    // before HC-18; after its migration and Prisma generation, the generated BookingStatus type
    // and this runtime set both contain ARRIVED and WORK_DONE.
    const labels = await this.prisma.$queryRaw<{ status: string }[]>`
      SELECT e.enumlabel AS status
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE t.typname = 'BookingStatus'
    `;
    for (const { status } of labels) {
      if (
        status === 'ASSIGNED' ||
        status === 'EN_ROUTE' ||
        status === 'IN_PROGRESS' ||
        status === 'ARRIVED' ||
        status === 'WORK_DONE' ||
        status === 'COMPLETED' ||
        status === 'CANCELLED'
      ) {
        this.availableBookingStatuses.add(status);
      }
    }
  }

  async overview(technicianId: string): Promise<TechnicianOverview> {
    const profile = await this.prisma.technicianProfile.findUnique({
      where: { userId: technicianId },
      select: {
        isOnline: true,
        dispatchSuspended: true,
        serviceAreas: true,
        experienceYears: true,
        rating: true,
      },
    });
    if (!profile)
      throw AppException.notFound(
        'Không tìm thấy hồ sơ kỹ thuật viên',
        'TECHNICIAN_PROFILE_MISSING',
      );
    const [user, stats] = await Promise.all([
      this.users.technicianContact(technicianId),
      this.bookings.technicianOverview(technicianId),
    ]);
    if (!user) throw AppException.notFound();
    return { ...user, ...profile, ...stats };
  }

  setOnline(technicianId: string, isOnline: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<
        { is_online: boolean }[]
      >`SELECT is_online FROM technician_profiles WHERE user_id = ${technicianId}::uuid FOR NO KEY UPDATE`;
      if (!current)
        throw AppException.notFound(
          'Không tìm thấy hồ sơ kỹ thuật viên',
          'TECHNICIAN_PROFILE_MISSING',
        );
      if (current.is_online === isOnline) return { isOnline };
      await tx.technicianProfile.update({
        where: { userId: technicianId },
        data: { isOnline, onlineHistory: { create: { isOnline } } },
      });
      const type = 'technician.online.changed';
      await tx.auditLog.create({
        data: {
          actorId: technicianId,
          actorRole: 'TECHNICIAN',
          action: type,
          entityType: 'TechnicianProfile',
          entityId: technicianId,
          metadata: { isOnline },
        },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'TechnicianProfile',
          aggregateId: technicianId,
          type,
          payload: { technicianId, isOnline },
        },
      });
      return { isOnline };
    });
  }

  async job(technicianId: string, bookingId: string): Promise<TechnicianJob> {
    const [job] = await this.jobs(technicianId, { limit: 1 }, bookingId);
    if (!job) throw AppException.notFound('Không tìm thấy công việc');
    return job;
  }

  async jobs(
    technicianId: string,
    query: TechnicianJobsQuery,
    bookingId?: string,
  ): Promise<TechnicianJob[]> {
    const profile = await this.prisma.technicianProfile.findUnique({
      where: { userId: technicianId },
      select: { dispatchSuspended: true, isOnline: true },
    });
    if (!profile) {
      throw AppException.notFound(
        'Không tìm thấy hồ sơ kỹ thuật viên',
        'TECHNICIAN_PROFILE_MISSING',
      );
    }

    const includeOffers = !query.status || query.status === 'OFFERED';
    const requestedBookingStatuses = query.status
      ? query.status === 'OFFERED'
        ? []
        : [query.status]
      : // Danh sách mặc định chỉ có việc đang làm. Mở đúng một việc thì thêm COMPLETED: thợ phải xem lại
        // được việc vừa thu tiền xong, thay vì nhận "Không tìm thấy công việc".
        bookingId
        ? [...activeStatuses, 'COMPLETED' as const]
        : [...activeStatuses];
    const bookingStatuses = requestedBookingStatuses
      .filter((status) => this.availableBookingStatuses.has(status))
      .map((status) => status as BookingStatus);
    const cursorDate = query.cursor
      ? await this.resolveCursor(technicianId, query.cursor, query.status, bookingStatuses)
      : null;
    const afterCursor = cursorDate
      ? {
          OR: [
            { scheduledStart: { gt: cursorDate.scheduledStart } },
            { scheduledStart: cursorDate.scheduledStart, id: { gt: query.cursor! } },
          ],
        }
      : {};
    const take = query.limit + 1;
    const now = new Date();

    const [offers, bookings] = await Promise.all([
      includeOffers && profile.isOnline && !profile.dispatchSuspended
        ? this.prisma.dispatchOffer.findMany({
            where: {
              technicianId,
              bookingId,
              status: 'PENDING',
              expiresAt: { gt: now },
              booking: {
                status: 'PENDING_DISPATCH',
                ...(cursorDate ? afterCursor : {}),
              },
            },
            include: {
              booking: { include: { service: { select: { title: true } } } },
            },
            orderBy: [{ booking: { scheduledStart: 'asc' } }, { bookingId: 'asc' }],
            take,
          })
        : Promise.resolve([]),
      bookingStatuses.length
        ? this.prisma.booking.findMany({
            where: { id: bookingId, technicianId, status: { in: bookingStatuses }, ...afterCursor },
            include: {
              service: { select: { title: true } },
              customer: { select: { fullName: true } },
              // Mốc hoàn tất quyết định còn được xem tên và địa chỉ khách hay không (24 giờ).
              ...(query.status === 'COMPLETED' || bookingId
                ? {
                    statusHistory: {
                      where: { to: 'COMPLETED' },
                      orderBy: { createdAt: 'desc' },
                      take: 1,
                    },
                  }
                : {}),
            },
            orderBy: [{ scheduledStart: 'asc' }, { id: 'asc' }],
            take,
          })
        : Promise.resolve([]),
    ]);

    return [
      ...offers.map(({ booking, expiresAt }) =>
        toTechnicianJob(booking, { mode: 'OFFER', offerExpiresAt: expiresAt }),
      ),
      ...bookings.map((booking) =>
        toTechnicianJob(booking, {
          mode: 'ASSIGNED',
          completedAt:
            'statusHistory' in booking ? (booking.statusHistory[0]?.createdAt ?? null) : null,
        }),
      ),
    ]
      .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart) || a.id.localeCompare(b.id))
      .slice(0, query.limit);
  }

  /**
   * HC-43: số KTV đang nhận việc và có khu vực phục vụ này. Đây là proxy "thợ gần" ở mức quận
   * (schema chưa lưu toạ độ nhà thợ); recommendation dùng để giải thích độ sẵn sàng.
   */
  countServingArea(area: string): Promise<number> {
    return this.prisma.technicianProfile.count({
      where: { serviceAreas: { has: area }, dispatchSuspended: false },
    });
  }

  private async resolveCursor(
    technicianId: string,
    cursor: string,
    status: TechnicianJobsQuery['status'],
    bookingStatuses: BookingStatus[],
  ): Promise<{ scheduledStart: Date } | null> {
    const pendingOffer = {
      offers: {
        some: {
          technicianId,
          status: 'PENDING' as const,
          expiresAt: { gt: new Date() },
          booking: { status: 'PENDING_DISPATCH' as const },
        },
      },
    };
    const visibleToFilter =
      status === 'OFFERED'
        ? pendingOffer
        : status
          ? { technicianId, status: { in: bookingStatuses } }
          : { OR: [{ technicianId, status: { in: bookingStatuses } }, pendingOffer] };
    const booking = await this.prisma.booking.findFirst({
      where: { id: cursor, ...visibleToFilter },
      select: { scheduledStart: true },
    });
    if (!booking) throw AppException.notFound('Không tìm thấy vị trí phân trang');
    return booking;
  }
}

export type BookingForJob = {
  id: string;
  code: string;
  status: string;
  scheduledStart: Date;
  scheduledEnd: Date;
  service: { title: string };
  customer?: { fullName: string };
  addressSnapshot: unknown;
};

export function toTechnicianJob(
  booking: BookingForJob,
  access: { mode: 'OFFER'; offerExpiresAt: Date } | { mode: 'ASSIGNED'; completedAt: Date | null },
): TechnicianJob {
  const snapshot = isRecord(booking.addressSnapshot) ? booking.addressSnapshot : {};
  const assignedAccess = access.mode === 'ASSIGNED';
  const inPrivacyWindow =
    assignedAccess &&
    (activeStatuses.includes(booking.status as (typeof activeStatuses)[number]) ||
      (booking.status === 'COMPLETED' &&
        access.completedAt !== null &&
        Date.now() - access.completedAt.getTime() <= 24 * 60 * 60 * 1000));
  const address = inPrivacyWindow ? snapshot : null;
  const offerExpiresAt = access.mode === 'OFFER' ? access.offerExpiresAt.toISOString() : null;

  return {
    id: booking.id,
    code: booking.code,
    status: (access.mode === 'OFFER' ? 'OFFERED' : booking.status) as TechnicianJob['status'],
    scheduledStart: booking.scheduledStart.toISOString(),
    scheduledEnd: booking.scheduledEnd.toISOString(),
    serviceName: booking.service.title,
    distanceM: null,
    offerExpiresAt,
    customer: {
      fullName: inPrivacyWindow ? (booking.customer?.fullName ?? null) : null,
      ward: stringField(snapshot, 'ward'),
      district: stringField(snapshot, 'district'),
      address: address ? safeAddress(address) : null,
    },
  };
}

/** Whitelist customer location fields so a future snapshot extension cannot expose contact data. */
function safeAddress(snapshot: Record<string, unknown>): Record<string, unknown> {
  const fields = ['label', 'line1', 'ward', 'district', 'city'] as const;
  return Object.fromEntries(
    fields.flatMap((key) => (typeof snapshot[key] === 'string' ? [[key, snapshot[key]]] : [])),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' ? value : null;
}
