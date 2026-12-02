import type { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';

describe('RealtimeService', () => {
  it.each([
    ['emitToUser' as const, 'user:id-1'],
    ['emitToBooking' as const, 'booking:id-1'],
    ['emitToTicket' as const, 'ticket:id-1'],
  ])('%s emits to room %s', (method, room) => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const service = new RealtimeService({ namespace: { to } } as unknown as RealtimeGateway);

    service[method]('id-1', 'notification.created', { title: 'x' });

    expect(to).toHaveBeenCalledWith(room);
    expect(emit).toHaveBeenCalledWith('notification.created', { title: 'x' });
  });

  it('removeFromBooking takes the sockets of the user room out of the booking room', () => {
    const socketsLeave = jest.fn();
    const inRoom = jest.fn().mockReturnValue({ socketsLeave });
    const service = new RealtimeService({
      namespace: { in: inRoom },
    } as unknown as RealtimeGateway);

    service.removeFromBooking('user-1', 'booking-1');

    expect(inRoom).toHaveBeenCalledWith('user:user-1');
    expect(socketsLeave).toHaveBeenCalledWith('booking:booking-1');
  });
});
