import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { TechnicianModule } from '../technician';
import { BookingAvailabilityController } from './booking-availability.controller';
import { BookingAvailabilityService } from './booking-availability.service';
import { BookingRepository } from './booking.repository';
import { BookingTransitionService } from './booking-transition.service';

@Module({
  imports: [CatalogModule, TechnicianModule],
  controllers: [BookingAvailabilityController],
  providers: [BookingRepository, BookingAvailabilityService, BookingTransitionService],
  exports: [BookingAvailabilityService, BookingTransitionService],
})
export class BookingModule {}
