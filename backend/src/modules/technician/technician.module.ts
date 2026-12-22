import { UserDirectoryModule } from '../identity';
import { RealtimeModule } from '../realtime';
import { TrackingController, TrackingService, LocationGateway } from '../tracking';
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { ChatContactModule } from '../support';
import { AdminTechniciansController } from './controller/admin-technicians.controller';
import { AdminTechnicianService } from './service/admin-technician.service';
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
  imports: [
    RealtimeModule,
    BookingModule,
    CatalogModule,
    ChatContactModule,
    StorageModule,
    UserDirectoryModule,
  ],
  controllers: [
    TrackingController,
    TechnicianController,
    TechniciansController,
    TechnicianAvailabilityController,
    AdminTechniciansController,
  ],
  providers: [
    AdminTechnicianService,
    TrackingService,
    LocationGateway,
    TechnicianService,
    TechnicianRepository,
    BookingQueryClient,
    TechnicianDirectoryService,
    TechnicianAvailabilityService,
    TechnicianWorkflowService,
    TechnicianDispatchEventsHandler,
  ],
  // HC-53: trợ lý AI xem lịch trống qua index.ts như mọi module khác
  exports: [TechnicianService, TechnicianDirectoryService, TechnicianAvailabilityService],
})
export class TechnicianModule {}
