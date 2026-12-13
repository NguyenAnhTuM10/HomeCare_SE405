import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { TechnicianBookingStatus, TechnicianJob, TechnicianJobsQuery } from '@homecare/shared';
import type { BookingStatus } from '../../generated/prisma/enums';
import { AppException } from '../../common/http/app.exception';
import { PrismaService } from '../../common/prisma/prisma.service';

const activeStatuses = ['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'WORK_DONE'] as const;

@Injectable()
export class TechnicianService implements OnModuleInit {
  private readonly availableBookingStatuses = new Set<TechnicianBookingStatus>();

  constructor(private readonly prisma: PrismaService) {}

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

  async jobs(technicianId: string, query: TechnicianJobsQuery): Promise<TechnicianJob[]> {
    const profile = await this.prisma.technicianProfile.findUnique({
      where: { userId: technicianId },
      select: { dispatchSuspended: true },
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
      includeOffers && !profile.dispatchSuspended
        ? this.prisma.dispatchOffer.findMany({
            where: {
              technicianId,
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
            where: { technicianId, status: { in: bookingStatuses }, ...afterCursor },
            include: {
              service: { select: { title: true } },
              customer: { select: { fullName: true } },
              ...(query.status === 'COMPLETED'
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
