/**
 * Cấu hình module booking (HC-18, HC-33): nối route, service, repository và port địa chỉ.
 * Import CatalogModule để dùng Facade theo CLAUDE.md quy tắc 1, giữ repository và lệnh tạo booking nội bộ.
 */
import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { OWNED_ADDRESS_PORT } from './client/owned-address.port';
import { PendingProfileAddressAdapter } from './client/pending-profile-address.adapter';
import { AdminManualArrivalController } from './controller/admin-manual-arrival.controller';
import { BookingController } from './controller/booking.controller';
import { BookingCommandService } from './service/booking-command.service';
import { BookingQueryService } from './service/booking-query.service';
import { BookingTransitionService } from './service/booking-transition.service';
import { BookingRepository } from './repository/booking.repository';
@Module({
  imports: [CatalogModule],
  controllers: [BookingController, AdminManualArrivalController],
  providers: [
    BookingRepository,
    BookingTransitionService,
    BookingQueryService,
    BookingCommandService,
    // Token giữ hợp đồng tra địa chỉ ổn định khi HC-21 thay adapter tạm bằng ProfileService.
    { provide: OWNED_ADDRESS_PORT, useClass: PendingProfileAddressAdapter },
  ],
  // BookingQueryService: hàm đọc cho module khác (HC-35); BookingTransitionService: đổi trạng thái.
  exports: [BookingTransitionService, BookingQueryService],
})
export class BookingModule {}
