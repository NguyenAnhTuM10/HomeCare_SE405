/**
 * Layer client (HC-33): Port để BookingCommandService tra địa chỉ theo chủ sở hữu.
 * Profile giữ quyền đọc bảng địa chỉ theo CLAUDE.md quy tắc 1.
 */
import type { BookingAddressSnapshot } from '@homecare/shared';
import type { DbClient } from '../../../common/prisma/prisma.service';

// Adapter phải trả đủ snapshot khi tìm thấy, kể cả ward = null như schema profile.
export type OwnedAddress = Required<BookingAddressSnapshot>;
export const OWNED_ADDRESS_PORT = Symbol('OWNED_ADDRESS_PORT');

export interface OwnedAddressPort {
  /**
   * `tx` bắt buộc: lời gọi nằm trong giao dịch đặt lịch, đọc bằng kết nối khác thì nhiều người đặt cùng lúc
   * sẽ giữ hết kết nối rồi chờ nhau, tất cả nhận 500.
   */
  getOwnedAddress(userId: string, addressId: string, tx: DbClient): Promise<OwnedAddress | null>;
}
