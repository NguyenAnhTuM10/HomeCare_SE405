import type { HomeOverviewAlert, DeviceView, ReminderView } from '@homecare/shared';

const DAY_MS = 24 * 60 * 60 * 1000;
const DUE_SOON_DAYS = 7;
const LOW_HEALTH = 70;

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Số liệu bảo trì của từng máy (đợt 1, B5); điểm % do server ước tính theo ngày nên luôn là phần phụ. */
function usage(device: DeviceView, now: Date): string {
  const serviced = Date.parse(device.lastService);
  const since = Number.isNaN(serviced) ? Date.parse(device.createdAt) : serviced;
  const days = Math.max(0, Math.floor((now.getTime() - since) / DAY_MS));
  const elapsed = Number.isNaN(serviced)
    ? `Chưa bảo trì lần nào · đã thêm ${days} ngày`
    : `${days} ngày chưa bảo trì`;
  return `${elapsed} · nên ${device.cycleDays} ngày một lần`;
}

/**
 * HC-98: cảnh báo cho trang chủ từ dữ liệu gói C — nhắc bảo trì quá hạn/sắp tới và thiết bị
 * sức khỏe thấp (<70%). Mỗi máy chỉ một cảnh báo: giữ cái nặng hơn, bằng nhau thì giữ nhắc việc.
 * Hàm thuần để unit test, không đọc DB.
 */
export function buildHomeAlerts(
  devices: DeviceView[],
  reminders: ReminderView[],
  now: Date,
): HomeOverviewAlert[] {
  const alerts: HomeOverviewAlert[] = [];
  const byId = new Map(devices.map((device) => [device.id, device]));

  // Đẩy nhắc hạn sớm lên trước để khi một máy có nhiều nhắc thì giữ nhắc gấp nhất.
  for (const reminder of [...reminders].sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    if (reminder.status === 'done') continue;
    const due = Date.parse(`${reminder.dueDate}T00:00:00.000Z`);
    if (Number.isNaN(due)) continue;
    const daysUntil = Math.round((startOfUtcDay(new Date(due)) - startOfUtcDay(now)) / DAY_MS);
    if (!reminder.isOverdue && daysUntil > DUE_SOON_DAYS) continue;
    const device = reminder.deviceId ? byId.get(reminder.deviceId) : undefined;
    const when = reminder.isOverdue
      ? 'Quá hạn bảo trì'
      : `Đến hạn trong ${Math.max(0, daysUntil)} ngày`;
    alerts.push({
      id: `reminder:${reminder.id}`,
      kind: 'reminder',
      title: reminder.title,
      description: [when, reminder.deviceName, device && usage(device, now)]
        .filter(Boolean)
        .join(' · '),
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
      description: `${usage(device, now)} · sức khỏe ước tính ${device.health}% · ${device.room}`,
      level: device.health < 50 ? 'high' : 'medium',
      deviceId: device.id,
      reminderId: null,
    });
  }

  // Sắp ổn định: cùng mức thì nhắc việc (thêm trước) đứng trước cảnh báo máy nên được giữ.
  const rank = (alert: HomeOverviewAlert) => Number(alert.level === 'high');
  const seen = new Set<string>();
  return alerts
    .sort((a, b) => rank(b) - rank(a))
    .filter((alert) => {
      if (!alert.deviceId) return true;
      if (seen.has(alert.deviceId)) return false;
      seen.add(alert.deviceId);
      return true;
    })
    .sort((a, b) => rank(b) - rank(a) || a.title.localeCompare(b.title));
}
