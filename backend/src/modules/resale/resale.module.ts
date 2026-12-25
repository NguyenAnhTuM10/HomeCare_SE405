/**
 * Layer module: khai báo API và worker resale riêng theo spec §9.
 * AppModule nhận controller; WorkerModule đăng ký listener, processor và các phụ thuộc.
 * Spring: gần với @Configuration. `providers` là danh sách bean của module, `exports` là bean cho module khác
 * inject.
 * Class không có tên trong `providers` thì không inject được, dù đã gắn @Injectable().
 */
import { Module } from '@nestjs/common';
import { QueueModule } from '../../infra/queue';
import { StorageModule } from '../../infra/storage';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { IdentityModule, UserDirectoryModule } from '../identity';
import { PeopleModule } from '../people';
import { ProfileModule } from '../profile';
import { RealtimeEmitterModule } from '../realtime';
import { ResaleAdminController } from './controller/resale-admin.controller';
import { ResaleChatController } from './controller/resale-chat.controller';
import { ResaleInspectionController } from './controller/resale-inspection.controller';
import { ResaleMarketController } from './controller/resale-market.controller';
import { ResaleReportController } from './controller/resale-report.controller';
import { ResaleController } from './controller/resale.controller';
import { AccountLockedListener } from './listener/account-locked.listener';
import { BookingStatusListener } from './listener/booking-status.listener';
import { ComplaintListener } from './listener/complaint.listener';
import { OfferEventsListener } from './listener/offer-events.listener';
import { ListingPublishedListener } from './listener/listing-published.listener';
import { QuoteProposedListener } from './listener/quote-proposed.listener';
import { REPORT_EXPIRY } from './processor/report-expiry.job';
import { REPAIR_QUOTE_EXPIRY } from './processor/repair-quote-expiry.job';
import { RepairQuoteExpiryProcessor } from './processor/repair-quote-expiry.processor';
import { ReportExpiryProcessor } from './processor/report-expiry.processor';
import { ResaleChatRepository } from './repository/resale-chat.repository';
import { ResaleModerationRepository } from './repository/resale-moderation.repository';
import { ResaleRepository } from './repository/resale.repository';
import { ReportExpiryService } from './service/report-expiry.service';
import { ResaleAccessService } from './service/resale-access.service';
import { ResaleAdminQueryService } from './service/resale-admin-query.service';
import { ResaleChatPublisher } from './service/resale-chat.publisher';
import { ResaleChatService } from './service/resale-chat.service';
import { ResaleHistoryService } from './service/resale-history.service';
import { ResaleInspectionService } from './service/resale-inspection.service';
import { ResaleListingService } from './service/resale-listing.service';
import { ResaleMarketService } from './service/resale-market.service';
import { ResaleModerationService } from './service/resale-moderation.service';
import { ResaleOfferService } from './service/resale-offer.service';
import { ResalePhotoService } from './service/resale-photo.service';
import { ResaleRepairService } from './service/resale-repair.service';
import { ResaleReportService } from './service/resale-report.service';

import { ResaleCatalogRepository } from './repository/resale-catalog.repository';
import { ResaleCatalogService } from './service/resale-catalog.service';
import { PrismaResaleSaleService, ResaleSaleService } from './service/resale-sale.service';

const coreProviders = [
  ResaleRepository,
  ResaleHistoryService,
  ResaleInspectionService,
  ResalePhotoService,
  // Đóng đề nghị giá xảy ra ở cả API (đổi giá, ẩn tin) lẫn worker (hết hạn, khiếu nại).
  ResaleChatRepository,
  ResaleChatPublisher,
  ResaleOfferService,
  ReportExpiryService,
  ResaleRepairService,
  // Ẩn tin vì khóa xảy ra ở cả API (admin khóa mục đồ cũ) lẫn worker (tài khoản bị khóa).
  ResaleModerationRepository,
  ResaleAccessService,
  ResaleModerationService,
];

/**
 * Phần không có controller, dùng ở cả API lẫn worker: khóa, giữ, bán tin và danh mục cho chợ.
 * ResaleModule và ResaleWorkerModule import module này nên mỗi service chỉ có một bản trong một tiến trình.
 */
@Module({
  imports: [
    BookingModule,
    CatalogModule,
    StorageModule,
    UserDirectoryModule,
    RealtimeEmitterModule,
  ],
  providers: [
    ...coreProviders,
    { provide: ResaleSaleService, useClass: PrismaResaleSaleService },
    ResaleCatalogRepository,
    ResaleCatalogService,
  ],
  exports: [...coreProviders, ResaleSaleService, ResaleCatalogService],
})
export class ResaleSaleModule {}

@Module({
  imports: [
    BookingModule,
    CatalogModule,
    StorageModule,
    IdentityModule,
    PeopleModule,
    ProfileModule,
    UserDirectoryModule,
    RealtimeEmitterModule,
    ResaleSaleModule,
  ],
  controllers: [
    ResaleController,
    ResaleInspectionController,
    ResaleMarketController,
    ResaleChatController,
    ResaleReportController,
    ResaleAdminController,
  ],
  providers: [
    ResaleListingService,
    ResaleMarketService,
    ResaleChatService,
    ResaleReportService,
    ResaleAdminQueryService,
  ],
  exports: [ResaleSaleModule],
})
export class ResaleModule {}

@Module({
  imports: [
    BookingModule,
    CatalogModule,
    StorageModule,
    UserDirectoryModule,
    RealtimeEmitterModule,
    ResaleSaleModule,
    QueueModule.registerQueue({ name: REPORT_EXPIRY.queueName }),
    QueueModule.registerQueue({ name: REPAIR_QUOTE_EXPIRY.queueName }),
  ],
  providers: [
    BookingStatusListener,
    ComplaintListener,
    OfferEventsListener,
    AccountLockedListener,
    ListingPublishedListener,
    ReportExpiryProcessor,
    QuoteProposedListener,
    RepairQuoteExpiryProcessor,
  ],
})
export class ResaleWorkerModule {}
