/**
 * Layer module của KTV: nối controller công việc với dịch vụ booking và resale.
 * Spec resale §6.1: workflow KTV kiểm phiếu qua cổng công khai của resale.
 */
import { UserDirectoryModule } from '../identity';
import { RealtimeModule } from '../realtime';
import { ResaleModule } from '../resale';
import {
  TrackingController,
  LiveController,
  TrackingService,
  LocationGateway,
  MapTileController,
  MapTileService,
} from '../tracking';
import { Module } from '@nestjs/common';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { ChatContactModule } from '../support';
import { AdminTechniciansController } from './controller/admin-technicians.controller';
import { AdminTechnicianService } from './service/admin-technician.service';
import { TechnicianAvailabilityController } from './controller/technician-availability.controller';
import { TechniciansController } from './controller/technicians.controller';
import { TechnicianController } from './technician.controller';
import { TechnicianDemoService } from './service/technician-demo.service';
import { TechnicianAvailabilityService } from './service/technician-availability.service';
import { TechnicianDirectoryService } from './service/technician-directory.service';
import { TechnicianRepository } from './repository/technician.repository';
import { BookingQueryClient } from './client/booking-query.client';
import { TechnicianService } from './technician.service';
import { TechnicianDispatchEventsHandler } from './technician-dispatch-events.handler';
import { TechnicianWorkflowService } from './technician-workflow.service';
import { StorageModule } from '../../infra/storage';
import { MailModule } from '../../infra/mail';
import { QueueModule } from '../../infra/queue';
import {
  AdminTechnicianApplicationsController,
  TechnicianApplicationsController,
} from './controller/technician-applications.controller';
import { TechnicianApplicationListener } from './listener/technician-application.listener';
import { APPLICATION_MAIL } from './processor/application-mail.job';
import { ApplicationMailProcessor } from './processor/application-mail.processor';
import { TechnicianApplicationRepository } from './repository/technician-application.repository';
import { TechnicianApplicationService } from './service/technician-application.service';

@Module({
  imports: [
    RealtimeModule,
    BookingModule,
    CatalogModule,
    ChatContactModule,
    StorageModule,
    MailModule,
    // Thư kết quả đơn KTV chạy qua hàng đợi; chỉ worker mở processor.
    QueueModule.registerQueue({ name: APPLICATION_MAIL.queueName }),
    UserDirectoryModule,
    // Spec resale §6.1: workflow báo xong dùng dịch vụ đọc phiếu đã nộp.
    ResaleModule,
  ],
  controllers: [
    TrackingController,
    LiveController,
    MapTileController,
    TechnicianController,
    TechniciansController,
    TechnicianAvailabilityController,
    AdminTechniciansController,
    TechnicianApplicationsController,
    AdminTechnicianApplicationsController,
  ],
  providers: [
    AdminTechnicianService,
    TechnicianApplicationService,
    TechnicianApplicationRepository,
    TechnicianApplicationListener,
    ApplicationMailProcessor,
    TrackingService,
    LocationGateway,
    MapTileService,
    TechnicianService,
    TechnicianRepository,
    BookingQueryClient,
    TechnicianDirectoryService,
    TechnicianAvailabilityService,
    TechnicianWorkflowService,
    TechnicianDemoService,
    TechnicianDispatchEventsHandler,
  ],
  // HC-53: trợ lý AI xem lịch trống qua index.ts như mọi module khác
  exports: [
    TechnicianService,
    TechnicianDirectoryService,
    TechnicianAvailabilityService,
    TechnicianDemoService,
  ],
})
export class TechnicianModule {}
