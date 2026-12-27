// Module công cụ trình bày. Không có bảng riêng: chỉ gọi service của profile, booking và technician.
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { ProfileModule } from '../profile';
import { TechnicianModule } from '../technician';
import { DemoPlaceController } from './demo-place.controller';
import { DemoPlaceService } from './demo-place.service';

@Module({
  imports: [ProfileModule, BookingModule, TechnicianModule],
  controllers: [DemoPlaceController],
  providers: [DemoPlaceService],
})
export class DemoModule {}
