/**
 * Layer module: khai báo API và worker resale riêng theo spec §9.
 * AppModule nhận controller; WorkerModule chỉ đăng ký listener và các phụ thuộc.
 */
import { Module } from '@nestjs/common';
import { QueueModule } from '../../infra/queue';
import { StorageModule } from '../../infra/storage';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { IdentityModule, UserDirectoryModule } from '../identity';
import { RealtimeEmitterModule } from '../realtime';
import { ResaleChatController } from './controller/resale-chat.controller';
import { ResaleInspectionController } from './controller/resale-inspection.controller';
import { ResaleMarketController } from './controller/resale-market.controller';
import { ResaleController } from './controller/resale.controller';
import { BookingStatusListener } from './listener/booking-status.listener';
import { ComplaintListener } from './listener/complaint.listener';
import { OfferEventsListener } from './listener/offer-events.listener';
import { ListingPublishedListener } from './listener/listing-published.listener';
import { REPORT_EXPIRY } from './processor/report-expiry.job';
import { ReportExpiryProcessor } from './processor/report-expiry.processor';
import { ResaleChatRepository } from './repository/resale-chat.repository';
import { ResaleRepository } from './repository/resale.repository';
import { ReportExpiryService } from './service/report-expiry.service';
import { ResaleChatPublisher } from './service/resale-chat.publisher';
import { ResaleChatService } from './service/resale-chat.service';
import { ResaleHistoryService } from './service/resale-history.service';
import { ResaleInspectionService } from './service/resale-inspection.service';
import { ResaleListingService } from './service/resale-listing.service';
import { ResaleMarketService } from './service/resale-market.service';
import { ResaleOfferService } from './service/resale-offer.service';
import { ResalePhotoService } from './service/resale-photo.service';

const inspectionProviders = [
  ResaleRepository,
  ResaleHistoryService,
  ResaleInspectionService,
  ResalePhotoService,
  // Đóng đề nghị giá xảy ra ở cả API (đổi giá, ẩn tin) lẫn worker (hết hạn, khiếu nại).
  ResaleChatRepository,
  ResaleChatPublisher,
  ResaleOfferService,
  ReportExpiryService,
];

@Module({
  imports: [
    BookingModule,
    CatalogModule,
    StorageModule,
    IdentityModule,
    UserDirectoryModule,
    RealtimeEmitterModule,
  ],
  controllers: [
    ResaleController,
    ResaleInspectionController,
    ResaleMarketController,
    ResaleChatController,
  ],
  providers: [...inspectionProviders, ResaleListingService, ResaleMarketService, ResaleChatService],
  exports: [ResaleInspectionService],
})
export class ResaleModule {}

@Module({
  imports: [
    BookingModule,
    CatalogModule,
    StorageModule,
    RealtimeEmitterModule,
    QueueModule.registerQueue({ name: REPORT_EXPIRY.queueName }),
  ],
  providers: [
    ...inspectionProviders,
    BookingStatusListener,
    ComplaintListener,
    OfferEventsListener,
    ListingPublishedListener,
    ReportExpiryProcessor,
  ],
})
export class ResaleWorkerModule {}
