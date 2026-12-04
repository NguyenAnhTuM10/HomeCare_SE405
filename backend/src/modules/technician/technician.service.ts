import { Injectable } from '@nestjs/common';
import type { TechnicianBookingStatus, TechnicianJob, TechnicianJobsQuery } from '@homecare/shared';
import { AppException } from '../../common/http/app.exception';
import { PrismaService } from '../../common/prisma/prisma.service';

const activeStatuses = ['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'WORK_DONE'] as const;
const terminalStatuses = ['COMPLETED', 'CANCELLED'] as const;

@Injectable()
export class TechnicianService {
  constructor(private readonly prisma: PrismaService) {}

  async jobs(technicianId: string, query: TechnicianJobsQuery): Promise<TechnicianJob[]> {
    const profile = await this.prisma.technicianProfile.findUnique({
      where: { userId: technicianId },
      select: { dispatchSuspended: true },
    });
    if (!profile) throw AppException.notFound('Không tìm thấy hồ sơ kỹ thuật viên');

    const includeOffers = !query.status || query.status === 'OFFERED';
    const requestedBookingStatuses = query.status
      ? query.status === 'OFFERED'
        ? []
        : [query.status as TechnicianBookingStatus]
      : [...activeStatuses, ...terminalStatuses];

    // HC-18 extends BookingStatus. During rollout, a technician API instance can start before
    // the enum migration has reached its database, so only pass labels currently present in PG.
    // Once HC-18 is deployed the query naturally includes ARRIVED and WORK_DONE as well.
    const persistedStatuses = requestedBookingStatuses.length
      ? await this.prisma.$queryRaw<{ status: string }[]>`
          SELECT e.enumlabel AS status
          FROM pg_type t
          JOIN pg_enum e ON e.enumtypid = t.oid
          WHERE t.typname = 'BookingStatus'
        `
      : [];
    const availableStatuses = new Set(persistedStatuses.map(({ status }) => status));
    const bookingStatuses = requestedBookingStatuses.filter((status) =>
      availableStatuses.has(status),
    );

    const [offers, bookings] = await Promise.all([
      includeOffers && !profile.dispatchSuspended
        ? this.prisma.dispatchOffer.findMany({
            where: { technicianId, status: 'PENDING', expiresAt: { gt: new Date() } },
            include: {
              booking: { include: { service: { select: { title: true } } } },
            },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([]),
      bookingStatuses.length
        ? this.prisma.booking.findMany({
            // HC-18 owns the generated Prisma enum/migration. This module targets its published status
            // contract, including ARRIVED and WORK_DONE, while remaining independently buildable.
            where: { technicianId, status: { in: bookingStatuses as never[] } },
            include: {
              service: { select: { title: true } },
              customer: { select: { fullName: true } },
              statusHistory: {
                where: { to: 'COMPLETED' },
                orderBy: { createdAt: 'desc' },
                take: 1,
              },
            },
            orderBy: { scheduledStart: 'asc' },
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
          completedAt: booking.statusHistory[0]?.createdAt ?? null,
        }),
      ),
    ].sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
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
  const fields = ['label', 'line1', 'ward', 'district', 'city'];
  return Object.fromEntries(
    fields.flatMap((key) => (key in snapshot ? [[key, snapshot[key]]] : [])),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' ? value : null;
}
