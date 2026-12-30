/**
 * Layer client (HC-50): adapter thật của OwnedDevicePort.
 * Booking không đọc bảng devices; mọi truy vấn đi qua ProfileService để profile giữ quyền dữ liệu
 * và luôn lọc theo chủ sở hữu (CLAUDE.md quy tắc 1 và 3).
 */
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { ProfileService } from '../../profile';
import type { OwnedDevicePort } from './owned-device.port';

/** Spring: @Component. Đường đi: BookingCommandService → đây → ProfileService để kiểm tra chủ thiết bị. */
@Injectable()
export class ProfileDeviceAdapter implements OwnedDevicePort {
  // Hai module import lẫn nhau: đọc ProfileService muộn để chạy đúng dù file nào được nạp trước.
  constructor(
    @Inject(forwardRef(() => ProfileService)) private readonly profiles: ProfileService,
  ) {}

  isOwnedDevice(userId: string, deviceId: string, tx: DbClient): Promise<boolean> {
    return this.profiles.isOwnedDevice(userId, deviceId, tx);
  }
}
