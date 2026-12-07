/**
 * Public API of the notifications module. Other modules import ONLY from here:
 *   import { NotificationsModule, NotificationsService } from '../notifications';
 * To notify a user call `NotificationsService.send`, or emit an outbox event and add a listener here.
 */
export { NotificationsModule } from './notifications.module';
export { NotificationsWorkerModule } from './notifications-worker.module';
export { NotificationsService } from './service/notifications.service';
export type { SendOptions } from './service/notifications.service';
