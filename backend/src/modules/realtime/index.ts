/**
 * Public API of the realtime module. Other modules import ONLY from here:
 *   import { RealtimeModule, RealtimeService, RoomAccessRegistry } from '../realtime';
 */
export { RealtimeModule } from './realtime.module';
export { RealtimeService } from './realtime.service';
export { RoomAccessRegistry } from './room-access.registry';
export { RedisIoAdapter } from './redis-io.adapter';
export { RealtimeEmitterModule } from './realtime-emitter.module';
export { RealtimeEmitter } from './realtime.emitter';
export type { RealtimeSocket } from './realtime.types';
export { toSocketError } from './socket-error';
