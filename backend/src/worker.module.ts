import { Module } from '@nestjs/common';
import { CoreModule } from './common/core.module';
import { OutboxRelay } from './common/outbox/outbox.relay';
import { NotificationsWorkerModule } from './modules/notifications';
import { PaymentsWorkerModule } from './modules/payments';
import { QueueDemoModule } from './modules/queue-demo';
import { TechnicianModule } from './modules/technician';
import { DispatchHandler } from './modules/dispatch';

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
    QueueDemoModule,
    TechnicianModule,
    NotificationsWorkerModule,
    PaymentsWorkerModule,
  ],
  providers: [OutboxRelay, DispatchHandler],
})
export class WorkerModule {}
