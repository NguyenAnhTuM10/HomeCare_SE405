import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity';
import { CustomerProfileController } from './controller/customer-profile.controller';
import { ProfileController } from './controller/profile.controller';
import { ProfileRepository } from './repository/profile.repository';
import { ProfileService } from './service/profile.service';

/**
 * HC-21: hồ sơ, địa chỉ có toạ độ và phương thức thanh toán.
 * Booking dùng `ProfileService.getOwnedAddress` qua port (modules/booking/client/profile-address.adapter.ts).
 */
@Module({
  imports: [IdentityModule],
  controllers: [ProfileController, CustomerProfileController],
  providers: [ProfileRepository, ProfileService],
  exports: [ProfileService],
})
export class ProfileModule {}
