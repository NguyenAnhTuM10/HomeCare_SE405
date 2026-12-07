import { Module } from '@nestjs/common';
import { RealtimeEmitterModule } from '../realtime';
import { NotificationsListener } from './listener/notifications.listener';
import { NotificationDispatcher } from './processor/notification.dispatcher';
import { NotificationSettingsRepository } from './repository/notification-settings.repository';
import { NotificationRepository } from './repository/notification.repository';
import { NotificationsService } from './service/notifications.service';

/** `worker` role: turns outbox events into notifications and sends the pending deliveries. */
@Module({
  imports: [RealtimeEmitterModule],
  providers: [
    NotificationsService,
    NotificationRepository,
    NotificationSettingsRepository,
    NotificationsListener,
    NotificationDispatcher,
  ],
  exports: [NotificationsService],
})
export class NotificationsWorkerModule {}
