/**
 * Layer client (HC-33): Adapter tạm của OwnedAddressPort được BookingModule đăng ký.
 * Báo dịch vụ địa chỉ chưa sẵn sàng theo CLAUDE.md quy tắc 1 về ranh giới dữ liệu.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';
import type { OwnedAddress, OwnedAddressPort } from './owned-address.port';

@Injectable()
export class PendingProfileAddressAdapter implements OwnedAddressPort {
  // TODO(HC-21): thay adapter tạm bằng lời gọi ProfileService.getOwnedAddress qua modules/profile/index.ts.
  // Trả lỗi tạm thời để phân biệt với địa chỉ vắng mặt hoặc thuộc khách khác (CLAUDE.md quy tắc 3).
  async getOwnedAddress(): Promise<OwnedAddress | null> {
    throw new AppException(
      'DEPENDENCY_UNAVAILABLE',
      'Chức năng địa chỉ chưa sẵn sàng',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
