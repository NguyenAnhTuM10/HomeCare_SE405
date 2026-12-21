/**
 * Layer client (HC-50): Port để BookingCommandService xác nhận thiết bị thuộc khách trước khi gắn lịch.
 * Profile giữ quyền đọc bảng devices theo CLAUDE.md quy tắc 1.
 */
export const OWNED_DEVICE_PORT = Symbol('OWNED_DEVICE_PORT');

export interface OwnedDevicePort {
  isOwnedDevice(userId: string, deviceId: string): Promise<boolean>;
}
