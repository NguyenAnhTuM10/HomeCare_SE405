import { HttpStatus, Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { ClientEvent, RealtimeNamespace, locationUpdateSchema } from '@homecare/shared';
import { AppException } from '../../common/http/app.exception';
import { type RealtimeSocket, toSocketError } from '../realtime';
import { TrackingService } from './tracking.service';

@WebSocketGateway({ namespace: RealtimeNamespace })
export class LocationGateway {
  private readonly logger = new Logger(LocationGateway.name);
  constructor(private readonly tracking: TrackingService) {}
  @SubscribeMessage(ClientEvent.LOCATION_UPDATE)
  async update(@ConnectedSocket() socket: RealtimeSocket, @MessageBody() body: unknown) {
    try {
      const { user, tokenExpiresAt } = socket.data;
      if (Date.now() >= tokenExpiresAt) throw AppException.unauthenticated();
      if (user.role !== 'TECHNICIAN') throw AppException.forbidden();
      const parsed = locationUpdateSchema.safeParse(body);
      if (!parsed.success)
        throw new AppException('VALIDATION_FAILED', 'Invalid location', HttpStatus.BAD_REQUEST);
      const { bookingId, recordedAt, accuracy, ...point } = parsed.data;
      await this.tracking.record(user.id, bookingId, {
        ...point,
        accuracy: accuracy ?? null,
        recordedAt: new Date(recordedAt).toISOString(),
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, ...toSocketError(error, this.logger) };
    }
  }
}
