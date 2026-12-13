import type { BookingStatus, CancelReasonCode } from '@homecare/shared';
import type { ActorKind } from './booking.state';

const TWO_HOURS_MS = 2 * 60 * 60_000;
const NO_SHOW_WAIT_MS = 15 * 60_000;

export function hasTwoHoursRemaining(scheduledStart: Date, now: Date): boolean {
  return scheduledStart.getTime() - now.getTime() >= TWO_HOURS_MS;
}

export function hasWaitedForNoShow(arrivedAt: Date, now: Date): boolean {
  return now.getTime() - arrivedAt.getTime() >= NO_SHOW_WAIT_MS;
}

export function cancellationFee(
  status: BookingStatus,
  scheduledStart: Date,
  actor: ActorKind,
  reasonCode: CancelReasonCode,
  hasTechnician: boolean,
  lateFee: number,
  now: Date,
) {
  // Chỉ tính phí hủy muộn khi đã có KTV nhận việc: phí là để bù KTV đã giữ lịch hoặc đang trên đường,
  // chưa ai nhận thì không ai thiệt nên khách được hủy miễn phí.
  const isLateCustomerCancellation =
    actor === 'CUSTOMER' &&
    hasTechnician &&
    (status === 'EN_ROUTE' || status === 'ARRIVED' || !hasTwoHoursRemaining(scheduledStart, now));
  const missingTechnician =
    reasonCode === 'NO_TECHNICIAN' || reasonCode === 'TECHNICIAN_UNAVAILABLE';
  const amount =
    !missingTechnician && (reasonCode === 'CUSTOMER_NO_SHOW' || isLateCustomerCancellation)
      ? lateFee
      : 0;
  const technicianShare = hasTechnician ? Math.round((amount * 4) / 5) : 0;
  return { amount, technicianShare, platformShare: amount - technicianShare };
}
