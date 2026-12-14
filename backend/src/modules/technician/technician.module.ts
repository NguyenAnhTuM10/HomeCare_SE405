import { UserDirectoryModule } from '../identity';
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { ChatContactModule } from '../support';
import { TechnicianAvailabilityController } from './controller/technician-availability.controller';
import { TechniciansController } from './controller/technicians.controller';
import { TechnicianController } from './technician.controller';
import { TechnicianAvailabilityService } from './service/technician-availability.service';
import { TechnicianDirectoryService } from './service/technician-directory.service';
import { TechnicianRepository } from './repository/technician.repository';
import { BookingQueryClient } from './client/booking-query.client';
import { TechnicianService } from './technician.service';
import { TechnicianDispatchEventsHandler } from './technician-dispatch-events.handler';
import { TechnicianWorkflowService } from './technician-workflow.service';
import { StorageModule } from '../../infra/storage';

@Module({
  imports: [BookingModule, CatalogModule, ChatContactModule, StorageModule, UserDirectoryModule],
  controllers: [TechnicianController, TechniciansController, TechnicianAvailabilityController],
  providers: [
    TechnicianService,
    TechnicianRepository,
    BookingQueryClient,
    TechnicianDirectoryService,
    TechnicianAvailabilityService,
    TechnicianWorkflowService,
    TechnicianDispatchEventsHandler,
  ],
  exports: [TechnicianService, TechnicianDirectoryService],
})
export class TechnicianModule {}
