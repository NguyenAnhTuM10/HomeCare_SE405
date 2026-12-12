/**
 * Cấu hình module booking (HC-18, HC-33): nối route, service, repository và port địa chỉ.
 * Import CatalogModule để dùng Facade theo CLAUDE.md quy tắc 1, giữ repository và lệnh tạo booking nội bộ.
 */
import { forwardRef, Module } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { UserDirectoryModule } from '../identity';
import { ProfileModule } from '../profile';
import { PaymentsModule } from '../payments';
import { OWNED_ADDRESS_PORT } from './client/owned-address.port';
import { ProfileAddressAdapter } from './client/profile-address.adapter';
import { AdminManualArrivalController } from './controller/admin-manual-arrival.controller';
import { BookingController } from './controller/booking.controller';
import { BookingCommandService } from './service/booking-command.service';
import { BookingQueryService } from './service/booking-query.service';
import { BookingTransitionService } from './service/booking-transition.service';
import { BookingRepository } from './repository/booking.repository';
@Module({
  imports: [CatalogModule, ProfileModule, UserDirectoryModule, forwardRef(() => PaymentsModule)],
  controllers: [BookingController, AdminManualArrivalController],
  providers: [
    BookingRepository,
    BookingTransitionService,
    BookingQueryService,
    BookingCommandService,
    // HC-21: adapter thật gọi ProfileService.getOwnedAddress qua index của module profile.
    { provide: OWNED_ADDRESS_PORT, useClass: ProfileAddressAdapter },
  ],
  // BookingQueryService: hàm đọc cho module khác (HC-35); BookingTransitionService: đổi trạng thái.
  exports: [BookingTransitionService, BookingQueryService],
})
export class BookingModule {}
