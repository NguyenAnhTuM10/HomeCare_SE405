/**
 * Cấu hình module booking (HC-18, HC-33): nối route, service, repository và port địa chỉ.
 * Import CatalogModule để dùng Facade theo CLAUDE.md quy tắc 1, giữ repository và lệnh tạo booking nội bộ.
 * HC-118: cấp BookingWarrantyService cho module gọi lệnh tạo ca làm lại.
 */
import { forwardRef, Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { CatalogModule } from '../catalog';
import { UserDirectoryModule } from '../identity';
import { ProfileModule } from '../profile';
import { CustomerDebtsModule } from '../customer-debts';
import { InspectionQuoteGate } from './client/inspection-quote.gate';
import { OWNED_ADDRESS_PORT } from './client/owned-address.port';
import { ProfileAddressAdapter } from './client/profile-address.adapter';
import { OWNED_DEVICE_PORT } from './client/owned-device.port';
import { ProfileDeviceAdapter } from './client/profile-device.adapter';
import { AdminManualArrivalController } from './controller/admin-manual-arrival.controller';
import { BookingController } from './controller/booking.controller';
import { BookingReviewService } from './service/booking-review.service';
import { RepairQuoteService } from './service/repair-quote.service';
import { BookingCommandService } from './service/booking-command.service';
import { BookingInspectionService } from './service/booking-inspection.service';
import { BookingQueryService } from './service/booking-query.service';
import { BookingTransitionService } from './service/booking-transition.service';
import { BookingDemoService } from './service/booking-demo.service';
import { BookingWarrantyService } from './service/booking-warranty.service';
import { BookingRepository } from './repository/booking.repository';
@Module({
  // HC-106: chỉ import customer-debts (kiểm nợ, ghi phí hủy). Không import payments: payments đã
  // import booking, thêm chiều ngược sẽ thành vòng.
  imports: [
    StorageModule,
    CatalogModule,
    forwardRef(() => ProfileModule),
    UserDirectoryModule,
    CustomerDebtsModule,
  ],
  controllers: [BookingController, AdminManualArrivalController],
  providers: [
    BookingReviewService,
    RepairQuoteService,
    InspectionQuoteGate,
    BookingRepository,
    BookingTransitionService,
    BookingQueryService,
    BookingCommandService,
    // Spec resale §9: luồng đồ cũ dùng lệnh nội bộ cùng transaction.
    BookingInspectionService,
    BookingWarrantyService,
    BookingDemoService,
    // HC-21: adapter thật gọi ProfileService.getOwnedAddress qua index của module profile.
    { provide: OWNED_ADDRESS_PORT, useClass: ProfileAddressAdapter },
    // HC-50: adapter thật gọi ProfileService.isOwnedDevice qua index của module profile.
    { provide: OWNED_DEVICE_PORT, useClass: ProfileDeviceAdapter },
  ],
  // BookingQueryService: hàm đọc cho module khác (HC-35); BookingTransitionService: đổi trạng thái.
  // Spec resale §9: công khai lệnh kiểm định cho module resale, không mở route booking.
  exports: [
    BookingTransitionService,
    BookingQueryService,
    BookingWarrantyService,
    BookingDemoService,
    BookingInspectionService,
    InspectionQuoteGate,
    RepairQuoteService,
  ],
})
export class BookingModule {}
