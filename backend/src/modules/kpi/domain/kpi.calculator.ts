import type {
  AdminKpiBookingItem,
  AdminKpiBookingsResponse,
  AdminKpiDailyPoint,
  AdminKpiMetric,
  AdminKpiResponse,
  AdminKpiTotals,
} from '@homecare/shared';
import type { AdminKpiBookingFact } from '../../booking';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** HC-129: đến nơi muộn hơn giờ hẹn tối đa 10 phút vẫn tính đúng giờ. */
export const ON_TIME_GRACE_SECONDS = 10 * 60;

function ratio(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return Math.round((numerator / denominator) * 10_000) / 10_000;
}

function average(sum: number, count: number, digits = 2): number | null {
  if (count === 0) return null;
  const factor = 10 ** digits;
  return Math.round((sum / count) * factor) / factor;
}

export function vietnamDateKey(date: Date): string {
  return new Date(date.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Danh sách ngày Việt Nam trong [from, to), luôn có ít nhất một ngày. */
export function vietnamDateKeys(from: Date, to: Date): string[] {
  const startKey = vietnamDateKey(from);
  const endKey = vietnamDateKey(new Date(to.getTime() - 1));
  const keys: string[] = [];
  let cursor = Date.parse(`${startKey}T00:00:00.000Z`);
  const end = Date.parse(`${endKey}T00:00:00.000Z`);
  while (cursor <= end && keys.length < 367) {
    keys.push(new Date(cursor).toISOString().slice(0, 10));
    cursor += DAY_MS;
  }
  return keys.length > 0 ? keys : [startKey];
}

export function isOnTimeArrival(fact: AdminKpiBookingFact): boolean | null {
  if (!fact.arrivedAt) return null;
  return fact.arrivedAt.getTime() <= fact.scheduledStart.getTime() + ON_TIME_GRACE_SECONDS * 1000;
}

export function buildAdminKpi(
  facts: AdminKpiBookingFact[],
  disputedBookingIds: ReadonlySet<string>,
  from: string,
  to: string,
  now = new Date(),
): AdminKpiResponse {
  const dailyMap = new Map<
    string,
    AdminKpiDailyPoint & { ratingSum: number; ratingCount: number }
  >();
  for (const key of vietnamDateKeys(new Date(from), new Date(to))) {
    dailyMap.set(key, {
      date: key,
      totalBookings: 0,
      cancelledBookings: 0,
      completedBookings: 0,
      arrivedBookings: 0,
      onTimeBookings: 0,
      averageRating: null,
      ratingSum: 0,
      ratingCount: 0,
    });
  }

  let cancelledBookings = 0;
  let acceptSum = 0;
  let acceptedBookings = 0;
  let arrivedBookings = 0;
  let onTimeBookings = 0;
  let disputedBookings = 0;
  let redoBookings = 0;
  let ratingSum = 0;
  let ratingCount = 0;

  for (const fact of facts) {
    const cancelled = fact.status === 'CANCELLED';
    const arrived = fact.arrivedAt !== null;
    const onTime = isOnTimeArrival(fact) === true;
    const disputed = disputedBookingIds.has(fact.id);
    const redo = fact.parentBookingId !== null;
    const rating = fact.reviewStars;

    if (cancelled) cancelledBookings += 1;
    if (fact.acceptSeconds !== null) {
      acceptSum += fact.acceptSeconds;
      acceptedBookings += 1;
    }
    if (arrived) {
      arrivedBookings += 1;
      if (onTime) onTimeBookings += 1;
    }
    if (disputed) disputedBookings += 1;
    if (redo) redoBookings += 1;
    if (rating !== null) {
      ratingSum += rating;
      ratingCount += 1;
    }

    const day = dailyMap.get(vietnamDateKey(fact.createdAt));
    if (day) {
      day.totalBookings += 1;
      if (cancelled) day.cancelledBookings += 1;
      if (fact.status === 'COMPLETED') day.completedBookings += 1;
      if (arrived) day.arrivedBookings += 1;
      if (onTime) day.onTimeBookings += 1;
      if (rating !== null) {
        day.ratingSum += rating;
        day.ratingCount += 1;
      }
    }
  }

  const totals: AdminKpiTotals = {
    totalBookings: facts.length,
    cancelledBookings,
    cancelRate: ratio(cancelledBookings, facts.length),
    acceptedBookings,
    averageAcceptSeconds: average(acceptSum, acceptedBookings, 0),
    arrivedBookings,
    onTimeBookings,
    onTimeRate: ratio(onTimeBookings, arrivedBookings),
    disputedBookings,
    complaintRate: ratio(disputedBookings, facts.length),
    redoBookings,
    redoRate: ratio(redoBookings, facts.length),
    ratingCount,
    averageRating: average(ratingSum, ratingCount, 2),
  };

  const daily: AdminKpiDailyPoint[] = [...dailyMap.values()].map((day) => ({
    date: day.date,
    totalBookings: day.totalBookings,
    cancelledBookings: day.cancelledBookings,
    completedBookings: day.completedBookings,
    arrivedBookings: day.arrivedBookings,
    onTimeBookings: day.onTimeBookings,
    averageRating: average(day.ratingSum, day.ratingCount, 2),
  }));

  return { from, to, generatedAt: now.toISOString(), totals, daily };
}

function bookingNote(fact: AdminKpiBookingFact, metric: AdminKpiMetric): string | null {
  switch (metric) {
    case 'cancelled':
      return 'Đã hủy';
    case 'accept':
      return fact.acceptSeconds === null ? null : `Nhận ca sau ${fact.acceptSeconds} giây`;
    case 'on-time': {
      const onTime = isOnTimeArrival(fact);
      if (onTime === null || !fact.arrivedAt) return null;
      if (onTime) return 'Đúng giờ';
      const lateMinutes = Math.max(
        1,
        Math.ceil((fact.arrivedAt.getTime() - fact.scheduledStart.getTime()) / 60_000),
      );
      return `Trễ ${lateMinutes} phút`;
    }
    case 'complaint':
      return 'Có khiếu nại';
    case 'redo':
      return 'Ca làm lại';
    case 'rating':
      return fact.reviewStars === null ? null : `${fact.reviewStars} sao`;
    default:
      return null;
  }
}

export function filterKpiBookings(
  facts: AdminKpiBookingFact[],
  disputedBookingIds: ReadonlySet<string>,
  metric: AdminKpiMetric,
  from: string,
  to: string,
): AdminKpiBookingsResponse {
  const matched = facts.filter((fact) => {
    switch (metric) {
      case 'total':
        return true;
      case 'cancelled':
        return fact.status === 'CANCELLED';
      case 'accept':
        return fact.acceptSeconds !== null;
      case 'on-time':
        return fact.arrivedAt !== null;
      case 'complaint':
        return disputedBookingIds.has(fact.id);
      case 'redo':
        return fact.parentBookingId !== null;
      case 'rating':
        return fact.reviewStars !== null;
    }
  });
  // Danh sách đơn gốc mới nhất trước để admin đối chiếu nhanh.
  matched.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
  const items: AdminKpiBookingItem[] = matched.map((fact) => ({
    id: fact.id,
    code: fact.code,
    customerName: fact.customerName,
    serviceTitle: fact.serviceTitle,
    status: fact.status,
    scheduledStart: fact.scheduledStart.toISOString(),
    createdAt: fact.createdAt.toISOString(),
    note: bookingNote(fact, metric),
  }));
  return { metric, from, to, total: items.length, items };
}
