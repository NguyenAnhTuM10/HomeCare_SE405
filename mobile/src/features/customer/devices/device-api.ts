import type {
  DeviceInput,
  DeviceView,
  ReminderCreateInput,
  ReminderUpdateInput,
  ReminderView,
} from '@homecare/shared';
import { api } from '@/lib/api-client';

/** HC-23: API thiết bị/nhắc việc của chính khách đang đăng nhập. */
export function listDevices(): Promise<DeviceView[]> {
  return api<DeviceView[]>('/devices');
}

export function createDevice(input: DeviceInput): Promise<DeviceView> {
  return api<DeviceView>('/devices', { method: 'POST', body: input });
}

export function updateDevice(deviceId: string, input: DeviceInput): Promise<DeviceView> {
  return api<DeviceView>(`/devices/${deviceId}`, { method: 'PUT', body: input });
}

export function listReminders(): Promise<ReminderView[]> {
  return api<ReminderView[]>('/reminders');
}

export function createReminder(input: ReminderCreateInput): Promise<ReminderView> {
  return api<ReminderView>('/reminders', { method: 'POST', body: input });
}

export function updateReminder(
  reminderId: string,
  input: ReminderUpdateInput,
): Promise<ReminderView> {
  return api<ReminderView>(`/reminders/${reminderId}`, { method: 'PATCH', body: input });
}
