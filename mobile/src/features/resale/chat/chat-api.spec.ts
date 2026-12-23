/**
 * Kiểm hợp đồng của `chat-api` (brief M4): đường dẫn, body, Idempotency-Key và schema phản hồi.
 */
import { api } from '@/lib/api-client';
import {
  answerOffer,
  createOffer,
  getThread,
  getUnread,
  listMessages,
  listThreads,
  markRead,
  openThread,
  sendMessage,
} from './chat-api';

jest.mock('@/lib/api-client', () => ({ api: jest.fn() }), { virtual: true });

const id = '0196cc21-79e3-7123-8123-000000000001';
const time = '2026-12-23T10:00:00.000Z';
const offer = {
  id,
  amount: 900_000,
  listingPrice: 1_000_000,
  message: null,
  status: 'PENDING',
  createdAt: time,
  respondedAt: null,
};
const message = {
  id,
  threadId: id,
  senderSide: 'BUYER',
  clientMessageId: id,
  body: 'Máy còn không bạn?',
  offer: null,
  createdAt: time,
  readAt: null,
};
const thread = {
  id,
  side: 'BUYER',
  otherName: 'An',
  mode: 'OPEN',
  listing: {
    id,
    brand: 'LG',
    model: 'X',
    askingPrice: 1_000_000,
    available: true,
    photo: null,
  },
  lastMessage: null,
  unreadCount: 0,
  activeOffer: null,
};

const apiMock = jest.mocked(api);
beforeEach(() => apiMock.mockReset());

it.each<[string, () => Promise<unknown>, unknown, unknown[]]>([
  [
    'openThread',
    () => openThread('a b'),
    thread,
    ['/resale/listings/a%20b/thread', { method: 'POST' }],
  ],
  ['listThreads', () => listThreads(), { items: [thread], nextCursor: null }, ['/resale/threads']],
  [
    'listThreads có con trỏ',
    () => listThreads('a b'),
    { items: [], nextCursor: null },
    ['/resale/threads?cursor=a%20b'],
  ],
  ['getThread', () => getThread('a b'), thread, ['/resale/threads/a%20b']],
  [
    'listMessages',
    () => listMessages('t', id),
    { items: [message], nextCursor: null },
    ['/resale/threads/t/messages?before=' + id],
  ],
  [
    'sendMessage',
    () => sendMessage('t', { clientMessageId: id, body: 'x' }),
    message,
    ['/resale/threads/t/messages', { method: 'POST', body: { clientMessageId: id, body: 'x' } }],
  ],
  [
    'markRead',
    () => markRead('t', id),
    { unreadCount: 0 },
    ['/resale/threads/t/read', { method: 'POST', body: { upToMessageId: id } }],
  ],
  ['getUnread', () => getUnread(), { unreadCount: 3 }, ['/resale/unread']],
  [
    'createOffer',
    () => createOffer('l', { amount: 900_000 }, 'key'),
    { ...message, offer },
    [
      '/resale/listings/l/offers',
      { method: 'POST', body: { amount: 900_000 }, idempotencyKey: 'key' },
    ],
  ],
  ['đồng ý', () => answerOffer('o', true), offer, ['/resale/offers/o/accept', { method: 'POST' }]],
  [
    'từ chối',
    () => answerOffer('o', false),
    offer,
    ['/resale/offers/o/decline', { method: 'POST' }],
  ],
])('%s gọi đúng hợp đồng và từ chối phản hồi sai', async (_name, call, response, args) => {
  apiMock.mockResolvedValueOnce(response);
  await expect(call()).resolves.toBeDefined();
  expect(apiMock.mock.calls).toEqual([args]);
  apiMock.mockResolvedValueOnce({ sai: true });
  await expect(call()).rejects.toThrow();
});
