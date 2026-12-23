/**
 * Layer module: khai báo API và worker resale riêng theo spec §9.
 * AppModule nhận controller; WorkerModule chỉ đăng ký listener và các phụ thuộc.
 */
import { Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { ResaleController } from './controller/resale.controller';
import { BookingStatusListener } from './listener/booking-status.listener';
import { ResaleRepository } from './repository/resale.repository';
import { ResaleHistoryService } from './service/resale-history.service';
import { ResaleInspectionService } from './service/resale-inspection.service';
import { ResaleListingService } from './service/resale-listing.service';
import { ResalePhotoService } from './service/resale-photo.service';

const inspectionProviders = [ResaleRepository, ResaleHistoryService, ResaleInspectionService];

@Module({
  imports: [BookingModule, CatalogModule, StorageModule],
  controllers: [ResaleController],
  providers: [...inspectionProviders, ResaleListingService, ResalePhotoService],
  exports: [ResaleInspectionService],
})
export class ResaleModule {}

@Module({
  imports: [BookingModule, CatalogModule],
  providers: [...inspectionProviders, BookingStatusListener],
})
export class ResaleWorkerModule {}
