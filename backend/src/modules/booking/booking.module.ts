import { Module } from '@nestjs/common';
import { BookingTransitionService } from './booking-transition.service';
@Module({ providers: [BookingTransitionService], exports: [BookingTransitionService] })
export class BookingModule {}
