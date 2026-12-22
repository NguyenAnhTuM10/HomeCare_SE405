import { Module } from '@nestjs/common';
import { CoreModule } from './common/core.module';
import { OutboxRelay } from './common/outbox/outbox.relay';
import { AssistantWorkerModule } from './modules/assistant';
import { NotificationsWorkerModule } from './modules/notifications';
import { PaymentsWorkerModule } from './modules/payments';
import { QueueDemoModule } from './modules/queue-demo';
import { RecommendationWorkerModule } from './modules/recommendation';
import { TechnicianModule } from './modules/technician';
import { QueueModule } from './infra/queue';
import { BookingModule } from './modules/booking';
import { DispatchHandler, DispatchProcessor, DISPATCH_QUEUE } from './modules/dispatch';

/**
 * Root module for the `worker` role: no HTTP traffic, not behind the load balancer.
 * Runs the outbox relay, the notification dispatcher and the BullMQ processors (payment expiry,
 * dispatch offer timeouts, maintenance reminders: import the owning module here, see docs/specs/queue.md).
 * HC-36: PaymentsWorkerModule nghe Outbox để lên lịch và xử lý job hết hạn.
 */
@Module({
  // Each module that owns processors is imported here; the WorkerHost (CoreModule) starts them.
  // Process worker phải import module nào có processor thì job của module đó mới được xử lý.
  imports: [
    CoreModule,
    BookingModule,
    QueueModule.registerQueue({ name: DISPATCH_QUEUE }),
    QueueDemoModule,
    TechnicianModule,
    NotificationsWorkerModule,
    PaymentsWorkerModule,
    // HC-95: support bot (outbox listener + queue processor)
    AssistantWorkerModule,
    // HC-48: gợi ý chủ động (push + in-app) mỗi ngày
    RecommendationWorkerModule,
  ],
  providers: [OutboxRelay, DispatchHandler, DispatchProcessor],
})
export class WorkerModule {}
