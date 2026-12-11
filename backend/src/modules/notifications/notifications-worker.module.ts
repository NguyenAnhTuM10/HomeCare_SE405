import { Module } from '@nestjs/common';
import { MailModule } from '../../infra/mail';
import { UserDirectoryModule } from '../identity';
import { RealtimeEmitterModule } from '../realtime';
import { ExpoPushClient } from './client/expo-push.client';
import { NotificationsListener } from './listener/notifications.listener';
import { NotificationDispatcher } from './processor/notification.dispatcher';
import { NotificationSettingsRepository } from './repository/notification-settings.repository';
import { NotificationRepository } from './repository/notification.repository';
import { NotificationSender } from './service/notification-sender.service';
import { NotificationsService } from './service/notifications.service';

/** `worker` role: turns outbox events into notifications and sends the pending deliveries. */
@Module({
  imports: [RealtimeEmitterModule, UserDirectoryModule, MailModule],
  providers: [
    NotificationsService,
    NotificationRepository,
    NotificationSettingsRepository,
    NotificationsListener,
    NotificationDispatcher,
    NotificationSender,
    ExpoPushClient,
  ],
  exports: [NotificationsService],
})
export class NotificationsWorkerModule {}
