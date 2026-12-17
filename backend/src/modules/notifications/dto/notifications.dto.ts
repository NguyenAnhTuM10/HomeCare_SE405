import {
  listNotificationsQuerySchema,
  notificationPreferencesSchema,
  pushTokenSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class ListNotificationsQueryDto extends createZodDto(listNotificationsQuerySchema) {}
export class NotificationPreferencesDto extends createZodDto(notificationPreferencesSchema) {}
export class PushTokenDto extends createZodDto(pushTokenSchema) {}
