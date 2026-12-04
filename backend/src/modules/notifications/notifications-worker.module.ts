import { Module } from '@nestjs/common';
import { RealtimeEmitterModule } from '../realtime';
import { NotificationDispatcher } from './notification.dispatcher';
import { NotificationsListener } from './notifications.listener';
import { NotificationsService } from './notifications.service';

/** `worker` role: turns outbox events into notifications and sends the pending deliveries. */
@Module({
  imports: [RealtimeEmitterModule],
  providers: [NotificationsService, NotificationsListener, NotificationDispatcher],
  exports: [NotificationsService],
})
export class NotificationsWorkerModule {}
