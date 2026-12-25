import { Module } from '@nestjs/common';
import { BookingMaintenanceListener } from './listener/booking-maintenance.listener';
import { MaintenanceReminderScheduler } from './processor/maintenance-reminder.scheduler';
import { ProfileModule } from './profile.module';

/** HC-70: tiến trình worker chạy job tạo nhắc bảo trì theo chu kỳ; API replica không nạp module này. */
@Module({
  imports: [ProfileModule],
  providers: [MaintenanceReminderScheduler, BookingMaintenanceListener],
})
export class ProfileWorkerModule {}
