import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';
import { RoomAccessRegistry } from './room-access.registry';

@Module({
  imports: [IdentityModule],
  providers: [RealtimeGateway, RealtimeService, RoomAccessRegistry],
  exports: [RealtimeService, RoomAccessRegistry],
})
export class RealtimeModule {}
