/**
 * Public API of the realtime module. Other modules import ONLY from here:
 *   import { RealtimeModule, RealtimeService, RoomAccessRegistry } from '../realtime';
 */
export { RealtimeModule } from './realtime.module';
export { RealtimeService } from './realtime.service';
export { RoomAccessRegistry } from './room-access.registry';
export { RedisIoAdapter } from './redis-io.adapter';
