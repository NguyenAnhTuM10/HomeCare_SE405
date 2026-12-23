import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { SupportModule } from '../support';
import { AdminKpiController } from './controller/admin-kpi.controller';
import { KpiService } from './service/kpi.service';

/** HC-129: module KPI vận hành — chỉ đọc dữ liệu qua service công khai của booking và support. */
@Module({
  imports: [BookingModule, SupportModule],
  controllers: [AdminKpiController],
  providers: [KpiService],
  exports: [KpiService],
})
export class KpiModule {}
