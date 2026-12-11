import { Module } from '@nestjs/common';
import { TechnicianController } from './technician.controller';
import { TechnicianService } from './technician.service';
import { TechnicianDispatchEventsHandler } from './technician-dispatch-events.handler';
import { BookingModule } from '../booking';
import { TechnicianWorkflowService } from './technician-workflow.service';
import { StorageModule } from '../../infra/storage';

@Module({
  imports: [BookingModule, StorageModule],
  controllers: [TechnicianController],
  providers: [TechnicianService, TechnicianWorkflowService, TechnicianDispatchEventsHandler],
  exports: [TechnicianService],
})
export class TechnicianModule {}
