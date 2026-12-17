/** Layer domain (HC-45): who sees the booking chat and whether they may still write. Pure functions. */
import type { BookingStatus, ChatMode, ChatParticipantRole } from '@homecare/shared';
import type { BookingChatContext } from '../../booking';

const HOUR_MS = 60 * 60 * 1000;
/** After COMPLETED both sides may still write for this long, bound included (TEC-4, as technician.service) */
export const CHAT_OPEN_AFTER_COMPLETION_MS = 24 * HOUR_MS;
/** After the booking ends the technician still sees the chat for this long, bound included (TEC-4) */
export const CHAT_VISIBLE_TO_TECHNICIAN_MS = 7 * 24 * HOUR_MS;

/** From the technician being assigned until the job is paid */
const ACTIVE_STATUSES = new Set<BookingStatus>([
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'WORK_DONE',
]);

export interface ChatAccess {
  mode: ChatMode;
  role: ChatParticipantRole;
  customerId: string;
  technicianId: string;
}

/**
 * Whether the user may see the chat of this booking, and whether they may still write.
 * Null = no chat for them (the API answers NOT_FOUND). The table is in docs/specs/booking-chat.md 6.1.
 */
export function resolveChatAccess(
  booking: BookingChatContext | null,
  userId: string,
  now: Date,
): ChatAccess | null {
  if (!booking?.technicianId) return null;
  const { customerId, technicianId } = booking;
  const role: ChatParticipantRole | null =
    userId === customerId ? 'CUSTOMER' : userId === technicianId ? 'TECHNICIAN' : null;
  if (!role) return null;

  const mode = chatMode(booking, role, now);
  return mode ? { mode, role, customerId, technicianId } : null;
}

function chatMode(
  booking: BookingChatContext,
  role: ChatParticipantRole,
  now: Date,
): ChatMode | null {
  if (ACTIVE_STATUSES.has(booking.status)) return 'OPEN';
  if (booking.status !== 'COMPLETED' && booking.status !== 'CANCELLED') return null;

  // No end time (no history row) counts as long ended: closed, and hidden from the technician
  const sinceEnd = booking.endedAt ? now.getTime() - booking.endedAt.getTime() : Infinity;
  if (booking.status === 'COMPLETED' && sinceEnd <= CHAT_OPEN_AFTER_COMPLETION_MS) return 'OPEN';
  if (role === 'CUSTOMER' || sinceEnd <= CHAT_VISIBLE_TO_TECHNICIAN_MS) return 'READ_ONLY';
  return null;
}
