// Test tầng listener khi worker giao sự kiện trả giá (§6.8–6.9, §10).
// Kho có thể trả thiếu dòng hoặc đảo thứ tự, nhưng mỗi thẻ vẫn phải tới đúng hai bên.
import { randomUUID } from 'node:crypto';
import type { ResaleOffer } from '../../../generated/prisma/client';
import type { ResaleChatRepository } from '../repository/resale-chat.repository';
import type { ResaleChatPublisher } from '../service/resale-chat.publisher';
import { OfferEventsListener } from './offer-events.listener';

function makeOffer(status: ResaleOffer['status'] = 'CLOSED') {
  const buyerId = randomUUID();
  return {
    id: randomUUID(),
    threadId: randomUUID(),
    listingId: randomUUID(),
    buyerId,
    amount: 700_000,
    listingPrice: 1_000_000,
    message: null,
    status,
    createdAt: new Date(),
    respondedAt: null,
    thread: { buyerId, sellerId: randomUUID() },
  };
}

function setup(rows: ReturnType<typeof makeOffer>[]) {
  // Đảo kết quả để phát hiện listener phát theo thứ tự DB thay vì payload.
  const findOffersWithPeople: jest.MockedFunction<ResaleChatRepository['findOffersWithPeople']> =
    jest.fn().mockResolvedValue([...rows].reverse());
  const offerUpdated = jest.fn().mockResolvedValue(undefined);
  const listener = new OfferEventsListener(
    { findOffersWithPeople } as unknown as ResaleChatRepository,
    { offerUpdated } as unknown as ResaleChatPublisher,
  );
  return { listener, findOffersWithPeople, offerUpdated };
}

function expectedUpdate({ id, threadId, thread, status }: ReturnType<typeof makeOffer>) {
  return [thread, { threadId, offer: expect.objectContaining({ id, status }) }];
}

describe('OfferEventsListener', () => {
  it('skips the repository for an empty batch', async () => {
    const { listener, findOffersWithPeople, offerUpdated } = setup([]);
    await listener.onClosed({ offerIds: [] });
    expect(findOffersWithPeople).not.toHaveBeenCalled();
    expect(offerUpdated).not.toHaveBeenCalled();
  });

  it('reads a single answered offer in one batch', async () => {
    const row = makeOffer('ACCEPTED');
    const { listener, findOffersWithPeople, offerUpdated } = setup([row]);
    await listener.onAnswered({ offerId: row.id });
    expect(findOffersWithPeople.mock.calls).toEqual([[[row.id]]]);
    expect(offerUpdated.mock.calls).toEqual([expectedUpdate(row)]);
  });

  it.each([1, 100])(
    'publishes %i closed offers in payload order on each delivery',
    async (count) => {
      const rows = Array.from({ length: count }, () => makeOffer());
      const offerIds = rows.map(({ id }) => id);
      const { listener, findOffersWithPeople, offerUpdated } = setup(rows);
      // Relay có thể giao lại cùng sự kiện, mỗi lượt phải phát lại đúng trạng thái.
      for (let delivery = 0; delivery < 2; delivery++) {
        await listener.onClosed({ offerIds });
        expect(findOffersWithPeople.mock.calls).toEqual([[offerIds]]);
        expect(offerUpdated.mock.calls).toEqual(rows.map(expectedUpdate));
        findOffersWithPeople.mockClear();
        offerUpdated.mockClear();
      }
    },
  );

  it('skips a missing offer without dropping its neighbours', async () => {
    const rows = [makeOffer(), makeOffer()];
    const offerIds = [rows[0].id, randomUUID(), rows[1].id];
    const { listener, findOffersWithPeople, offerUpdated } = setup(rows);
    await listener.onClosed({ offerIds });
    expect(findOffersWithPeople.mock.calls).toEqual([[offerIds]]);
    expect(offerUpdated.mock.calls).toEqual(rows.map(expectedUpdate));
  });
});
