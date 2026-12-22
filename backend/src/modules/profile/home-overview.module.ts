import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { PaymentsModule } from '../payments';
import { HomeOverviewController } from './controller/home-overview.controller';
import { HomeOverviewService } from './service/home-overview.service';
import { ProfileModule } from './profile.module';

/**
 * HC-98: module lá cho trang chủ khách. Nằm trong vùng profile nhưng import PaymentsModule ở đây
 * (không import trong ProfileModule) để tránh vòng Profile -> Payments -> Booking -> Profile.
 */
@Module({
  imports: [ProfileModule, BookingModule, PaymentsModule],
  controllers: [HomeOverviewController],
  providers: [HomeOverviewService],
})
export class HomeOverviewModule {}
