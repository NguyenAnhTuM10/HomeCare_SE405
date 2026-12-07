import { Module } from '@nestjs/common';
import { NotificationsController } from './controller/notifications.controller';
import { NotificationSettingsRepository } from './repository/notification-settings.repository';
import { NotificationRepository } from './repository/notification.repository';
import { NotificationsService } from './service/notifications.service';

/** `api` role: the endpoints, and `send` for other modules. Sending happens in the worker. */
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationRepository, NotificationSettingsRepository],
  exports: [NotificationsService],
})
export class NotificationsModule {}
