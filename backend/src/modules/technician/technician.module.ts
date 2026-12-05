import { Module } from '@nestjs/common';
import { TechnicianController } from './technician.controller';
import { TechnicianService } from './technician.service';
import { TechnicianDispatchEventsHandler } from './technician-dispatch-events.handler';

@Module({
  controllers: [TechnicianController],
  providers: [TechnicianService, TechnicianDispatchEventsHandler],
  exports: [TechnicianService],
})
export class TechnicianModule {}
