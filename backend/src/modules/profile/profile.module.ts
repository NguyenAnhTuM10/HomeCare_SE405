import { forwardRef, Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { IdentityModule } from '../identity';
import { CustomerProfileController } from './controller/customer-profile.controller';
import { DeviceAccessController } from './controller/device-access.controller';
import { DeviceController } from './controller/device.controller';
import { ProfileController } from './controller/profile.controller';
import { ReminderController } from './controller/reminder.controller';
import { ProfileRepository } from './repository/profile.repository';
import { MaintenanceReminderService } from './service/maintenance-reminder.service';
import { ProfileService } from './service/profile.service';
import { ReverseAddressService } from './service/reverse-address.service';

/**
 * HC-21: hồ sơ, địa chỉ có toạ độ và phương thức thanh toán.
 * Booking dùng `ProfileService.getOwnedAddress` qua port (modules/booking/client/profile-address.adapter.ts).
 */
@Module({
  // HC-23: xác minh bookingId thuộc khách khi đặt lịch từ nhắc việc. Booking cũng import profile
  // (port địa chỉ), nên hai module dùng forwardRef để Nest phá vòng lặp.
  imports: [IdentityModule, forwardRef(() => BookingModule)],
  controllers: [
    ProfileController,
    CustomerProfileController,
    DeviceController,
    DeviceAccessController,
    ReminderController,
  ],
  providers: [ProfileRepository, ProfileService, MaintenanceReminderService, ReverseAddressService],
  exports: [ProfileService, MaintenanceReminderService, ReverseAddressService],
})
export class ProfileModule {}
