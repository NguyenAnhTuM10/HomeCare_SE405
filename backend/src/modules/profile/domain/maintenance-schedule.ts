import type { Device } from '../../../generated/prisma/client';
import { normalizeCycleDays } from './device-health';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Ngày UTC (bỏ giờ) để so với cột `@db.Date` của nhắc bảo trì. */
function utcDateOnly(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * HC-70: hạn bảo trì kế tiếp = mốc bảo trì gần nhất (hoặc ngày tạo thiết bị nếu chưa từng bảo trì)
 * cộng chu kỳ theo loại thiết bị. Ngày chỉ giữ phần ngày UTC để khớp kiểu `@db.Date`.
 */
export function maintenanceDueDate(
  device: Pick<Device, 'createdAt' | 'lastServicedAt'>,
  cycleDays: number,
): Date {
  const base = utcDateOnly(device.lastServicedAt ?? device.createdAt);
  const due = new Date(base.getTime() + normalizeCycleDays(cycleDays) * DAY_MS);
  return utcDateOnly(due);
}

/** Khóa idempotent theo thiết bị và hạn chu kỳ: chạy lại cùng chu kỳ không tạo nhắc thứ hai. */
export function reminderSourceKey(deviceId: string, dueDate: Date): string {
  return `auto:${deviceId}:${dueDate.toISOString().slice(0, 10)}`;
}

/** Đến hạn khi ngày hạn nhỏ hơn hoặc bằng hôm nay (UTC). */
export function isMaintenanceDue(dueDate: Date, now: Date): boolean {
  return utcDateOnly(dueDate).getTime() <= utcDateOnly(now).getTime();
}

/** Số ngày quá hạn (>= 0) tính theo ngày UTC, dùng cho ghi chú/audit. */
export function overdueDays(dueDate: Date, now: Date): number {
  return Math.max(
    0,
    Math.floor((utcDateOnly(now).getTime() - utcDateOnly(dueDate).getTime()) / DAY_MS),
  );
}
