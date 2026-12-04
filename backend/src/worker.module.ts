import { Module } from '@nestjs/common';
import { CoreModule } from './common/core.module';
import { OutboxRelay } from './common/outbox/outbox.relay';
import { NotificationsWorkerModule } from './modules/notifications';

/**
 * Root module for the `worker` role: no HTTP traffic, not behind the load balancer.
 * Runs the outbox relay and the notification dispatcher; later BullMQ processors (payment expiry,
 * dispatch offer timeouts, maintenance reminders) are added here.
 */
@Module({
  imports: [CoreModule, NotificationsWorkerModule],
  providers: [OutboxRelay],
})
export class WorkerModule {}
