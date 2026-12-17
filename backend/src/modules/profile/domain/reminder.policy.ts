import type { ReminderStatusView } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { ReminderStatus } from '../../../generated/prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * HC-23: bảng luật chuyển trạng thái nhắc việc, thuần logic (giống booking.state).
 * PENDING -> SCHEDULED khi khách đặt lịch từ nhắc; PENDING/SCHEDULED -> DONE khi đã bảo trì.
 * DONE là trạng thái cuối: không thể quay lại hay đổi tiếp.
 */
export function assertReminderTransition(
  from: ReminderStatus,
  to: 'SCHEDULED' | 'DONE',
  bookingId: string | undefined,
): void {
  if (from === 'DONE') {
    throw new AppException(
      'PROFILE_REMINDER_STATUS_INVALID',
      'Nhắc việc đã hoàn tất, không thể đổi trạng thái',
      409,
    );
  }
  if (from === 'SCHEDULED' && to === 'SCHEDULED') {
    throw new AppException('PROFILE_REMINDER_STATUS_INVALID', 'Nhắc việc đã được đặt lịch', 409);
  }
  if (to === 'SCHEDULED' && !bookingId) {
    throw new AppException(
      'PROFILE_REMINDER_BOOKING_REQUIRED',
      'Đặt lịch cho nhắc việc cần mã lịch hẹn',
      400,
    );
  }
}

export function toReminderStatusView(status: ReminderStatus): ReminderStatusView {
  if (status === 'DONE') return 'done';
  if (status === 'SCHEDULED') return 'scheduled';
  return 'pending';
}

/**
 * Nhắc đã hoàn tất không bao giờ quá hạn (bug mock 22/11). Nhắc đã đặt lịch cũng không
 * báo quá hạn vì đã có lịch xử lý; chỉ PENDING mới có thể quá hạn.
 */
export function isReminderOverdue(
  status: ReminderStatus,
  dueDate: Date,
  now = new Date(),
): boolean {
  if (status !== 'PENDING') return false;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const due = Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate());
  return due < today;
}

/** Đếm số ngày còn lại tới hạn (âm nghĩa là quá hạn), tính theo ngày UTC. */
export function daysUntilDue(dueDate: Date, now = new Date()): number {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const due = Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate());
  return Math.round((due - today) / DAY_MS);
}
