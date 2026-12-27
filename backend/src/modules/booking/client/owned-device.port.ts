/**
 * Layer client (HC-50): Port để BookingCommandService xác nhận thiết bị thuộc khách trước khi gắn lịch.
 * Profile giữ quyền đọc bảng devices theo CLAUDE.md quy tắc 1.
 */
import type { DbClient } from '../../../common/prisma/prisma.service';

export const OWNED_DEVICE_PORT = Symbol('OWNED_DEVICE_PORT');

export interface OwnedDevicePort {
  /** `tx` bắt buộc, cùng lý do với `OwnedAddressPort`. */
  isOwnedDevice(userId: string, deviceId: string, tx: DbClient): Promise<boolean>;
}
