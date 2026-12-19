import type { DeviceMaintenanceView, DeviceView, ReminderView } from '@homecare/shared';
import type { Device, DeviceMaintenance } from '../../../generated/prisma/client';
import { computeDeviceHealth } from '../domain/device-health';
import { isReminderOverdue, toReminderStatusView } from '../domain/reminder.policy';
import type { ReminderRow } from '../repository/profile.repository';

/** Ngày dạng YYYY-MM-DD theo UTC, đúng dạng ô date của mock. */
export function toDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function toDeviceView(device: Device, cycleDays: number, now = new Date()): DeviceView {
  const health = computeDeviceHealth({
    lastServicedAt: device.lastServicedAt,
    createdAt: device.createdAt,
    cycleDays,
    now,
  });

  return {
    id: device.id,
    name: device.name,
    type: device.type,
    brand: device.brand ?? 'Chưa cập nhật',
    room: device.room ?? 'Chưa phân phòng',
    model: device.model ?? null,
    serial: device.serial ?? null,
    qrToken: device.qrToken,
    status: health.status,
    health: health.score,
    energy: 'Ổn định',
    nextService: toDateOnly(health.nextServiceAt),
    lastService: health.lastServiceAt ? toDateOnly(health.lastServiceAt) : 'Chưa có',
    warranty: device.warrantyUntil ? toDateOnly(device.warrantyUntil) : 'Chưa cập nhật',
    tone: health.tone,
    cycleDays: health.cycleDays,
    createdAt: device.createdAt.toISOString(),
    updatedAt: device.updatedAt.toISOString(),
  };
}

export function toDeviceMaintenanceView(row: DeviceMaintenance): DeviceMaintenanceView {
  return {
    id: row.id,
    deviceId: row.deviceId,
    performedAt: row.performedAt.toISOString(),
    serviceId: row.serviceId,
    bookingId: row.bookingId,
    reminderId: row.reminderId,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toReminderView(reminder: ReminderRow, now = new Date()): ReminderView {
  return {
    id: reminder.id,
    deviceId: reminder.deviceId,
    deviceName: reminder.device?.name ?? 'Thiết bị',
    title: reminder.title,
    type: reminder.type,
    domain: reminder.domain,
    dueDate: toDateOnly(reminder.dueDate),
    note: reminder.note ?? '',
    status: toReminderStatusView(reminder.status),
    bookingId: reminder.bookingId,
    completedAt: reminder.completedAt?.toISOString() ?? null,
    isOverdue: isReminderOverdue(reminder.status, reminder.dueDate, now),
    createdAt: reminder.createdAt.toISOString(),
    updatedAt: reminder.updatedAt.toISOString(),
  };
}
