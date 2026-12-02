import { Injectable } from '@nestjs/common';
import { Room, ServerEvent } from '@homecare/shared';
import { RealtimeGateway } from './realtime.gateway';

/**
 * How other modules push events to clients, on whichever replica they are connected to.
 * `api` role only: the worker has no Socket.IO server.
 */
@Injectable()
export class RealtimeService {
  constructor(private readonly gateway: RealtimeGateway) {}

  emitToUser(userId: string, event: ServerEvent, payload: object): void {
    this.emit(Room.user(userId), event, payload);
  }

  emitToBooking(bookingId: string, event: ServerEvent, payload: object): void {
    this.emit(Room.booking(bookingId), event, payload);
  }

  emitToTicket(ticketId: string, event: ServerEvent, payload: object): void {
    this.emit(Room.ticket(ticketId), event, payload);
  }

  /**
   * Takes every socket of the user, on all replicas, out of the booking room: they stop receiving
   * its events. For when the user loses access (technician reassigned, booking cancelled); the
   * module that owns the booking calls it. Does nothing if they were not in the room.
   */
  removeFromBooking(userId: string, bookingId: string): void {
    this.gateway.namespace.in(Room.user(userId)).socketsLeave(Room.booking(bookingId));
  }

  private emit(room: string, event: ServerEvent, payload: object): void {
    this.gateway.namespace.to(room).emit(event, payload);
  }
}
