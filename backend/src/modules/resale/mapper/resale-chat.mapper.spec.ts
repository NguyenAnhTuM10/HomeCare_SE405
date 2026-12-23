/**
 * Test unit của layer mapper: kiểm hợp đồng chat §6.5, §6.8 và §7.
 * Dùng schema dùng chung để phát hiện trường riêng tư bị trả ra API.
 */
import { resaleMessageSchema, resaleThreadSchema } from '@homecare/shared';
import type { MessageRow, ThreadRow } from '../repository/resale-chat.repository';
import { toMessage, toThread } from './resale-chat.mapper';

const listingId = '00000000-0000-4000-8000-000000000001';
const threadId = '00000000-0000-4000-8000-000000000002';
const photo = '00000000-0000-4000-8000-000000000003';
const buyerId = '00000000-0000-4000-8000-000000000004';
const sellerId = '00000000-0000-4000-8000-000000000005';
const messageId = '00000000-0000-4000-8000-000000000006';
const clientMessageId = '00000000-0000-4000-8000-000000000007';
const offerId = '00000000-0000-4000-8000-000000000008';
const createdAt = new Date('2026-12-22T04:05:06.000Z');
const body = 'Gọi 0901234567 hoặc xem https://example.com/may';

const row = {
  id: threadId,
  listingId,
  buyerId,
  sellerId,
  createdAt,
  lastMessageAt: createdAt,
  listing: {
    id: listingId,
    brand: 'LG',
    model: 'F2',
    askingPrice: 800_000,
    photoKeys: ['resale/listing/' + sellerId + '/' + photo + '.jpg'],
  },
} as ThreadRow;

const message: MessageRow = {
  id: messageId,
  threadId,
  senderId: buyerId,
  clientMessageId,
  body,
  offerId: null,
  offer: null,
  createdAt,
  readAt: null,
};

const offer = {
  id: offerId,
  threadId,
  listingId,
  buyerId,
  amount: 500_000,
  listingPrice: 800_000,
  message: 'Mình ghé chiều nay',
  status: 'ACCEPTED',
  respondedAt: new Date('2026-12-22T05:06:07.000Z'),
  createdAt,
} as const;

describe('resale chat mapper (§6.5, §6.8, §7)', () => {
  it('maps a message to the sender side and keeps raw phone numbers and links', () => {
    expect(resaleMessageSchema.parse(toMessage(message, row))).toEqual({
      id: messageId,
      threadId,
      senderSide: 'BUYER',
      clientMessageId,
      body,
      offer: null,
      createdAt: '2026-12-22T04:05:06.000Z',
      readAt: null,
    });
  });

  it('maps thread details and an active offer without exposing participant IDs', () => {
    const thread = toThread(row, buyerId, {
      otherName: 'Người bán',
      mode: 'OPEN',
      available: true,
      last: { ...message, senderId: sellerId },
      unread: 1,
      offer,
    });
    expect(resaleThreadSchema.parse(thread)).toEqual({
      id: threadId,
      side: 'BUYER',
      otherName: 'Người bán',
      mode: 'OPEN',
      listing: {
        id: listingId,
        brand: 'LG',
        model: 'F2',
        askingPrice: 800_000,
        available: true,
        photo,
      },
      lastMessage: { body, senderSide: 'SELLER', createdAt: '2026-12-22T04:05:06.000Z' },
      unreadCount: 1,
      activeOffer: {
        id: offerId,
        amount: 500_000,
        listingPrice: 800_000,
        message: 'Mình ghé chiều nay',
        status: 'ACCEPTED',
        createdAt: '2026-12-22T04:05:06.000Z',
        respondedAt: '2026-12-22T05:06:07.000Z',
      },
    });
  });

  it.each([
    [buyerId, 'BUYER', null],
    [sellerId, 'SELLER', photo],
  ])('exposes a hidden listing photo only to the owner (%s)', (viewerId, side, expectedPhoto) => {
    const thread = toThread(row, viewerId, {
      otherName: 'Bên còn lại',
      mode: 'OPEN',
      available: false,
      last: undefined,
      unread: 0,
      offer: undefined,
    });
    expect(resaleThreadSchema.parse(thread)).toMatchObject({
      side,
      mode: 'OPEN',
      listing: { available: false, photo: expectedPhoto },
      lastMessage: null,
      unreadCount: 0,
      activeOffer: null,
    });
  });
});
