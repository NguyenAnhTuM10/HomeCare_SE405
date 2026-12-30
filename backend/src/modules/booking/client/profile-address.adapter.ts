/**
 * Layer client (HC-33, nối ở HC-21): adapter thật của OwnedAddressPort.
 * Booking không đọc bảng addresses; mọi truy vấn đi qua ProfileService để profile giữ quyền dữ liệu
 * và luôn lọc theo chủ sở hữu (CLAUDE.md quy tắc 1 và 3).
 */
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { ProfileService } from '../../profile';
import type { OwnedAddress, OwnedAddressPort } from './owned-address.port';

/** Spring: @Component. Đường đi: BookingCommandService → đây → ProfileService để kiểm tra chủ địa chỉ. */
@Injectable()
export class ProfileAddressAdapter implements OwnedAddressPort {
  // Hai module import lẫn nhau: đọc ProfileService muộn để chạy đúng dù file nào được nạp trước.
  constructor(
    @Inject(forwardRef(() => ProfileService)) private readonly profiles: ProfileService,
  ) {}

  getOwnedAddress(userId: string, addressId: string, tx: DbClient): Promise<OwnedAddress | null> {
    return this.profiles.getOwnedAddress(userId, addressId, tx);
  }
}
