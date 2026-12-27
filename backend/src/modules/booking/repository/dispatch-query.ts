import type { DbClient } from '../../../common/prisma/prisma.service';
import { TECHNICIAN_OCCUPYING_BOOKING_STATUSES } from '../domain/booking.state';

/**
 * Đơn mẫu để trình bày (`HC-DEMO-`, do `pnpm db:demo` tạo) không chiếm giờ của thợ. Nếu tính, khách đặt "ngay bây giờ"
 * lúc trình bày luôn trùng giờ đơn mẫu và lời mời chạy sang thợ khác. Đơn thật không bao giờ mang mã này.
 */
export const realBookings = { NOT: { code: { startsWith: 'HC-DEMO-' } } };

export async function lockDispatchBooking(tx: DbClient, id: string, version?: number) {
  await tx.$queryRaw`SELECT id FROM bookings WHERE id=${id}::uuid FOR UPDATE`;
  return tx.booking.findFirst({
    where: { id, version, status: 'PENDING_DISPATCH', technicianId: null },
    select: {
      version: true,
      customerId: true,
      serviceId: true,
      preferredTechnicianId: true,
      statusHistory: {
        where: {
          from: null,
          to: 'PENDING_DISPATCH',
          metadata: { path: ['emergency'], equals: true },
        },
        select: { id: true },
        take: 1,
      },
      lat: true,
      lng: true,
      addressSnapshot: true,
      scheduledStart: true,
      scheduledEnd: true,
    },
  });
}

export async function familiarTechnician(
  tx: DbClient,
  customerId: string,
  technicianId?: string | null,
) {
  if (!technicianId) return null;
  const completed = await tx.booking.findFirst({
    where: { customerId, technicianId, status: 'COMPLETED' },
    select: { technicianId: true },
  });
  return completed?.technicianId ?? null;
}

export async function dispatchHistory(
  tx: DbClient,
  ids: string[],
  customerId: string,
  preferred: string | null,
) {
  const familiar =
    preferred && ids.includes(preferred) && (await familiarTechnician(tx, customerId, preferred));
  const jobs = await tx.booking.findMany({
    where: {
      technicianId: { in: ids },
      status: { in: [...TECHNICIAN_OCCUPYING_BOOKING_STATUSES] },
      ...realBookings,
    },
    select: { technicianId: true, scheduledStart: true, scheduledEnd: true },
  });
  const drops = await tx.bookingStatusHistory.groupBy({
    by: ['actorId'],
    where: {
      actorRole: 'TECHNICIAN',
      actorId: { in: ids },
      from: 'ASSIGNED',
      to: 'PENDING_DISPATCH',
    },
    _count: true,
  });
  return { preferred: familiar ? preferred : null, jobs, drops };
}

export function dispatchDropHistory(tx: DbClient, bookingId: string) {
  return tx.bookingStatusHistory.findMany({
    where: { bookingId, actorRole: 'TECHNICIAN', from: 'ASSIGNED', to: 'PENDING_DISPATCH' },
    select: { actorId: true },
  });
}

export function dispatchQueue(tx: DbClient) {
  return tx.booking.findMany({
    where: { status: 'PENDING_DISPATCH', technicianId: null },
    orderBy: [{ scheduledStart: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      code: true,
      version: true,
      scheduledStart: true,
      service: { select: { title: true } },
      offers: {
        where: { status: 'PENDING' },
        select: { id: true, technician: { select: { user: { select: { fullName: true } } } } },
      },
    },
  });
}
