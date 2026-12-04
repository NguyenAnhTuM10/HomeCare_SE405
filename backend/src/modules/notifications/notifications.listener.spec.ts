import { NotificationsListener } from './notifications.listener';
import type { NotificationsService } from './notifications.service';

describe('NotificationsListener', () => {
  const send = jest.fn();
  const listener = new NotificationsListener({ send } as unknown as NotificationsService);
  const meta = { eventId: 'e1' };
  const booking = {
    bookingId: 'b1',
    code: 'HC-001',
    from: 'PENDING_DISPATCH',
    to: 'ASSIGNED',
    customerId: 'customer',
    technicianId: 'tech',
  };

  beforeEach(() => send.mockReset());

  it('welcomes a new user once per event', async () => {
    await listener.onUserRegistered({ userId: 'u1', fullName: 'Bảo' }, meta);
    expect(send).toHaveBeenCalledWith(
      'u1',
      'account.welcome',
      { fullName: 'Bảo' },
      { dedupeKey: 'e1:u1' },
    );
  });

  it('tells both the customer and the technician about an assignment', async () => {
    await listener.onBookingStatusChanged(booking, meta);
    expect(send.mock.calls.map(([userId, , data, opts]) => [userId, data.audience, opts])).toEqual([
      ['customer', 'CUSTOMER', { dedupeKey: 'e1:customer' }],
      ['tech', 'TECHNICIAN', { dedupeKey: 'e1:tech' }],
    ]);
  });

  it('tells only the customer that the technician is on the way', async () => {
    await listener.onBookingStatusChanged({ ...booking, to: 'EN_ROUTE' }, meta);
    expect(send.mock.calls.map(([userId]) => userId)).toEqual(['customer']);
  });

  it('skips the technician when none is assigned', async () => {
    await listener.onBookingStatusChanged(
      { ...booking, to: 'CANCELLED', technicianId: null },
      meta,
    );
    expect(send.mock.calls.map(([userId]) => userId)).toEqual(['customer']);
  });

  it('lets a failure through so the outbox retries the event', async () => {
    send.mockRejectedValue(new Error('db down'));
    await expect(
      listener.onUserRegistered({ userId: 'u1', fullName: 'Bảo' }, meta),
    ).rejects.toThrow('db down');
  });
});
