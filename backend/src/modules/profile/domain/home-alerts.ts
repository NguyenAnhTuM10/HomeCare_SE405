import type { HomeOverviewAlert, DeviceView, ReminderView } from '@homecare/shared';

const DAY_MS = 24 * 60 * 60 * 1000;
const DUE_SOON_DAYS = 7;
const LOW_HEALTH = 70;

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * HC-98: cảnh báo cho trang chủ từ dữ liệu gói C — nhắc bảo trì quá hạn/sắp tới và thiết bị
 * sức khỏe thấp (<70%). Hàm thuần để unit test, không đọc DB.
 */
export function buildHomeAlerts(
  devices: DeviceView[],
  reminders: ReminderView[],
  now: Date,
): HomeOverviewAlert[] {
  const alerts: HomeOverviewAlert[] = [];

  for (const reminder of reminders) {
    if (reminder.status === 'done') continue;
    const due = Date.parse(`${reminder.dueDate}T00:00:00.000Z`);
    if (Number.isNaN(due)) continue;
    const daysUntil = Math.round((startOfUtcDay(new Date(due)) - startOfUtcDay(now)) / DAY_MS);
    if (!reminder.isOverdue && daysUntil > DUE_SOON_DAYS) continue;
    alerts.push({
      id: `reminder:${reminder.id}`,
      kind: 'reminder',
      title: reminder.title,
      description: reminder.isOverdue
        ? `Quá hạn bảo trì${reminder.deviceName ? ` · ${reminder.deviceName}` : ''}`
        : `Đến hạn trong ${Math.max(0, daysUntil)} ngày${reminder.deviceName ? ` · ${reminder.deviceName}` : ''}`,
      level: reminder.isOverdue ? 'high' : 'medium',
      deviceId: reminder.deviceId,
      reminderId: reminder.id,
    });
  }

  for (const device of devices) {
    if (device.health >= LOW_HEALTH) continue;
    alerts.push({
      id: `device:${device.id}`,
      kind: 'device',
      title: `${device.name} cần kiểm tra`,
      description: `Sức khỏe ${device.health}% · ${device.room}`,
      level: device.health < 50 ? 'high' : 'medium',
      deviceId: device.id,
      reminderId: null,
    });
  }

  return alerts.sort(
    (a, b) =>
      Number(b.level === 'high') - Number(a.level === 'high') || a.title.localeCompare(b.title),
  );
}
