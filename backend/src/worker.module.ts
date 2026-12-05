import { Injectable, Logger, Module } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { CoreModule } from './common/core.module';
import { OutboxRelay } from './common/outbox/outbox.relay';
import { QueueDemoModule } from './modules/queue-demo';
import { TechnicianModule } from './modules/technician';

/**
 * Example consumer. TODO(TV4): replace with NotificationsModule listeners
 * (send the welcome email through Mailpit, create an in-app notification...).
 * Handlers must be idempotent — the outbox delivers at-least-once.
 */
@Injectable()
class IdentityEventsLogger {
  private readonly logger = new Logger('IdentityEvents');

  @OnEvent('identity.user_registered')
  onUserRegistered(payload: { userId: string; email: string | null }): void {
    this.logger.log({ payload }, 'New customer registered');
  }
}

/**
 * Root module for the `worker` role: no HTTP traffic, not behind the load balancer.
 * Runs the outbox relay and the BullMQ processors (payment expiry, dispatch offer timeouts,
 * maintenance reminders: import the owning module here, see docs/specs/queue.md).
 */
@Module({
  // Each module that owns processors is imported here; the WorkerHost (CoreModule) starts them.
  // Process worker phải import module nào có processor thì job của module đó mới được xử lý.
  imports: [CoreModule, QueueDemoModule, TechnicianModule],
  providers: [OutboxRelay, IdentityEventsLogger],
})
export class WorkerModule {}
