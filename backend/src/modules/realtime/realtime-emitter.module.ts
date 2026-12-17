import { Module } from '@nestjs/common';
import { RealtimeEmitter } from './realtime.emitter';

/** Safe to import in the worker: unlike RealtimeModule it starts no gateway. */
@Module({
  providers: [RealtimeEmitter],
  exports: [RealtimeEmitter],
})
export class RealtimeEmitterModule {}
