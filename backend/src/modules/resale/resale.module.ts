/**
 * Layer module: khai báo API và worker resale riêng theo spec §9.
 * AppModule nhận controller; WorkerModule chỉ đăng ký listener và các phụ thuộc.
 */
import { Module } from '@nestjs/common';
import { QueueModule } from '../../infra/queue';
import { StorageModule } from '../../infra/storage';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { IdentityModule } from '../identity';
import { ResaleInspectionController } from './controller/resale-inspection.controller';
import { ResaleMarketController } from './controller/resale-market.controller';
import { ResaleController } from './controller/resale.controller';
import { BookingStatusListener } from './listener/booking-status.listener';
import { ComplaintListener } from './listener/complaint.listener';
import { ListingPublishedListener } from './listener/listing-published.listener';
import { QuoteProposedListener } from './listener/quote-proposed.listener';
import { REPORT_EXPIRY } from './processor/report-expiry.job';
import { REPAIR_QUOTE_EXPIRY } from './processor/repair-quote-expiry.job';
import { RepairQuoteExpiryProcessor } from './processor/repair-quote-expiry.processor';
import { ReportExpiryProcessor } from './processor/report-expiry.processor';
import { ReportExpiryService } from './service/report-expiry.service';
import { ResaleMarketService } from './service/resale-market.service';
import { ResaleRepository } from './repository/resale.repository';
import { ResaleHistoryService } from './service/resale-history.service';
import { ResaleInspectionService } from './service/resale-inspection.service';
import { ResaleListingService } from './service/resale-listing.service';
import { ResalePhotoService } from './service/resale-photo.service';
import { ResaleRepairService } from './service/resale-repair.service';

const inspectionProviders = [
  ResaleRepository,
  ResaleHistoryService,
  ResaleInspectionService,
  ResalePhotoService,
  ReportExpiryService,
  ResaleRepairService,
];

@Module({
  imports: [BookingModule, CatalogModule, StorageModule, IdentityModule],
  controllers: [ResaleController, ResaleInspectionController, ResaleMarketController],
  providers: [...inspectionProviders, ResaleListingService, ResaleMarketService],
  exports: [ResaleInspectionService],
})
export class ResaleModule {}

@Module({
  imports: [
    BookingModule,
    CatalogModule,
    StorageModule,
    QueueModule.registerQueue({ name: REPORT_EXPIRY.queueName }),
    QueueModule.registerQueue({ name: REPAIR_QUOTE_EXPIRY.queueName }),
  ],
  providers: [
    ...inspectionProviders,
    BookingStatusListener,
    ComplaintListener,
    ListingPublishedListener,
    ReportExpiryProcessor,
    QuoteProposedListener,
    RepairQuoteExpiryProcessor,
  ],
})
export class ResaleWorkerModule {}
