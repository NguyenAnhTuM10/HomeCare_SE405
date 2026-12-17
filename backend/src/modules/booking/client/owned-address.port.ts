/**
 * Layer client (HC-33): Port để BookingCommandService tra địa chỉ theo chủ sở hữu.
 * Profile giữ quyền đọc bảng địa chỉ theo CLAUDE.md quy tắc 1.
 */
import type { BookingAddressSnapshot } from '@homecare/shared';

// Adapter phải trả đủ snapshot khi tìm thấy, kể cả ward = null như schema profile.
export type OwnedAddress = Required<BookingAddressSnapshot>;
export const OWNED_ADDRESS_PORT = Symbol('OWNED_ADDRESS_PORT');

export interface OwnedAddressPort {
  getOwnedAddress(userId: string, addressId: string): Promise<OwnedAddress | null>;
}
