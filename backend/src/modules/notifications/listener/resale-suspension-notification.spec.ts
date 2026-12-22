/**
 * Unit thông báo treo tin (§6.5, §10): chỉ gửi mã tin cho người bán và chống trùng khi giao lại.
 */
import { NotificationsListener } from './notifications.listener';
import type { NotificationsService } from '../service/notifications.service';

describe('resale listing suspension notification', () => {
  it('sends only the listing id to the seller', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const listener = new NotificationsListener({ send } as unknown as NotificationsService);
    const listingId = '01938a5e-7c2a-7bb1-9d41-1a2b3c4d5e6f';
    const sellerId = '01938a5e-7c2a-7bb1-9d41-1a2b3c4d5e70';

    await listener.onListingSuspended(
      { listingId, sellerId, reporterId: 'private', description: 'private' },
      { eventId: 'event-id' },
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      sellerId,
      'resale.listing_suspended',
      { listingId },
      { dedupeKey: `event-id:${sellerId}` },
    );
  });
});
