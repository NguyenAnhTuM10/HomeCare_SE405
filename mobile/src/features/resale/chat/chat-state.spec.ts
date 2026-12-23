/**
 * Test luật thuần của chat và trả giá (brief M4a, M4b, M4c; spec mục 6.8, 6.9).
 */
import type { ResaleMessage, ResaleOffer, ResaleThread } from '@homecare/shared';
import {
  applyOffer,
  bumpThread,
  chatErrorMessage,
  mergeMessages,
  offerInputError,
  offerStatusLabel,
  pinOffer,
  previewText,
  quickOffers,
  settlePending,
  timeline,
  type PendingMessage,
} from './chat-state';

const at = (second: number) => `2026-12-23T10:00:0${second}.000Z`;
const message = (
  id: string,
  second: number,
  extra: Partial<ResaleMessage> = {},
): ResaleMessage => ({
  id,
  threadId: 't1',
  senderSide: 'SELLER',
  clientMessageId: 'c-' + id,
  body: id,
  offer: null,
  createdAt: at(second),
  readAt: null,
  ...extra,
});
const waiting = (id: string, second: number): PendingMessage => ({
  clientMessageId: id,
  body: id,
  createdAt: at(second),
  state: 'sending',
});
const offer: ResaleOffer = {
  id: 'o1',
  amount: 900_000,
  listingPrice: 1_000_000,
  message: null,
  status: 'PENDING',
  createdAt: at(1),
  respondedAt: null,
};

describe('mergeMessages (M4a)', () => {
  it('sắp mới nhất trước theo (createdAt, id), kể cả khi tới lệch thứ tự', () => {
    const merged = mergeMessages([message('b', 2)], [message('c', 3), message('a', 2)]);
    expect(merged.map((item) => item.id)).toEqual(['c', 'b', 'a']);
  });

  it('không nhân đôi tin về từ cả socket và REST, bản mới tới thắng', () => {
    const merged = mergeMessages([message('a', 1)], [message('a', 1, { readAt: at(5) })]);
    expect(merged).toHaveLength(1);
    expect(merged[0].readAt).toBe(at(5));
  });
});

describe('tin đang gửi (M4a)', () => {
  it('bỏ tin chờ khi socket báo tin thật trước phản hồi REST', () => {
    const real = message('a', 2, { clientMessageId: 'x' });
    expect(settlePending([waiting('x', 1), waiting('y', 3)], [real])).toEqual([waiting('y', 3)]);
  });

  it('tin chờ nằm dưới cùng, mới nhất trước, key giữ nguyên khi thành tin thật', () => {
    const before = timeline([message('a', 5)], [waiting('x', 1), waiting('y', 2)]);
    expect(before.map((item) => item.key)).toEqual(['y', 'x', 'c-a']);
    expect(before.map((item) => item.kind)).toEqual(['pending', 'pending', 'message']);
    const after = timeline([message('b', 6, { clientMessageId: 'x' })], [waiting('x', 1)]);
    expect(after.map((item) => [item.kind, item.key])).toEqual([['message', 'x']]);
  });
});

it('đổi trạng thái thẻ trả giá, không đụng tin khác', () => {
  const messages = [message('a', 1, { offer }), message('b', 2)];
  const next = applyOffer(messages, { ...offer, status: 'ACCEPTED' });
  expect(next[0].offer?.status).toBe('ACCEPTED');
  expect(next[1]).toBe(messages[1]);
});

// §6.9: socket có thể tới muộn hoặc lệch thứ tự, thẻ trả giá chỉ được đi tới.
describe('thẻ trả giá không quay ngược (§6.9)', () => {
  const card = (status: ResaleOffer['status']) => [
    message('a', 1, { offer: { ...offer, status } }),
  ];

  it.each([
    ['DECLINED', 'PENDING'],
    ['CLOSED', 'PENDING'],
    ['CLOSED', 'ACCEPTED'],
    ['DECLINED', 'ACCEPTED'],
    ['ACCEPTED', 'PENDING'],
  ] as const)('applyOffer: đã %s thì bỏ sự kiện %s đến muộn', (current, late) => {
    const next = applyOffer(card(current), { ...offer, status: late });
    expect(next[0].offer?.status).toBe(current);
  });

  it.each([
    ['PENDING', 'ACCEPTED'],
    ['PENDING', 'DECLINED'],
    ['PENDING', 'CLOSED'],
    ['ACCEPTED', 'CLOSED'],
  ] as const)('applyOffer: vẫn đổi %s sang %s', (current, next) => {
    expect(applyOffer(card(current), { ...offer, status: next })[0].offer?.status).toBe(next);
  });

  it.each(['DECLINED', 'CLOSED'] as const)(
    'mergeMessages: tin thẻ PENDING đến muộn không lật lại %s',
    (current) => {
      const merged = mergeMessages(card(current), card('PENDING'));
      expect(merged[0].offer?.status).toBe(current);
    },
  );

  // Phản hồi REST hoặc sự kiện cũ tới sau khi đề nghị đã đóng không được ghim lại nút trả lời.
  it('pinOffer: bản cũ ACCEPTED đến muộn không ghim lại đề nghị đã đóng', () => {
    const stale = { ...offer, status: 'ACCEPTED' as const };
    expect(
      pinOffer({ ...thread('t1'), activeOffer: null }, stale, card('CLOSED'))?.activeOffer,
    ).toBeNull();
    expect(
      pinOffer({ ...thread('t1'), activeOffer: stale }, stale, card('CLOSED'))?.activeOffer,
    ).toBeNull();
  });

  it('pinOffer: đề nghị khác đã đóng thì giữ đề nghị đang ghim', () => {
    const pinned = { ...offer, id: 'offer-moi', status: 'PENDING' as const };
    const closed = { ...offer, status: 'CLOSED' as const };
    const next = pinOffer({ ...thread('t1'), activeOffer: pinned }, closed, card('CLOSED'));
    expect(next?.activeOffer).toBe(pinned);
  });

  it('pinOffer: đề nghị mới được ghim, kể cả khi thẻ chưa về', () => {
    expect(pinOffer({ ...thread('t1'), activeOffer: null }, offer, [])?.activeOffer).toBe(offer);
  });
});

const thread = (id: string, unreadCount = 0): ResaleThread => ({
  id,
  side: 'BUYER',
  otherName: 'An',
  mode: 'OPEN',
  listing: {
    id: 'l1',
    brand: 'LG',
    model: 'X',
    askingPrice: 1_000_000,
    available: true,
    photo: null,
  },
  lastMessage: null,
  unreadCount,
  activeOffer: null,
});

describe('bumpThread (M4c)', () => {
  const list = [thread('t0'), thread('t1', 1)];

  it('đưa cuộc có tin lên đầu và tăng số chưa đọc khi là tin bên kia', () => {
    const next = bumpThread(list, message('a', 1));
    expect(next.map((item) => item.id)).toEqual(['t1', 't0']);
    expect(next[0].unreadCount).toBe(2);
    expect(next[0].lastMessage).toEqual({ body: 'a', senderSide: 'SELLER', createdAt: at(1) });
  });

  it('không tăng cho tin của mình hoặc cuộc đang mở', () => {
    expect(bumpThread(list, message('a', 1, { senderSide: 'BUYER' }))[0].unreadCount).toBe(1);
    expect(bumpThread(list, message('a', 1), 't1')[0].unreadCount).toBe(1);
  });

  it('cuộc chưa có trong danh sách thì trả lại đúng mảng cũ', () => {
    expect(bumpThread(list, message('a', 1, { threadId: 'khac' }))).toBe(list);
  });
});

describe('giá trả (M4b)', () => {
  it('giảm 5, 10, 15% làm tròn xuống nghìn đồng', () => {
    expect(quickOffers(2_990_000)).toEqual([
      { percent: 5, amount: 2_840_000 },
      { percent: 10, amount: 2_691_000 },
      { percent: 15, amount: 2_541_000 },
    ]);
  });

  it('không xuống dưới mức thấp nhất, bỏ mức trùng hoặc bằng giá đăng', () => {
    expect(quickOffers(110_000)).toEqual([
      { percent: 5, amount: 104_000 },
      { percent: 10, amount: 100_000 },
    ]);
    expect(quickOffers(100_000)).toEqual([]);
  });

  it('chặn giá không hợp lệ trước khi gửi', () => {
    expect(offerInputError('', 1_000_000)).toBeNull();
    expect(offerInputError('500000', 1_000_000)).toBeNull();
    expect(offerInputError('999999', 1_000_000)).toBeNull();
    expect(offerInputError('499999', 1_000_000)).toContain('thấp nhất');
    expect(offerInputError('1000000', 1_000_000)).toContain('thấp hơn giá đăng');
    expect(offerInputError('1.5', 1_000_000)).toBe('Giá chỉ gồm chữ số');
  });
});

it('nhãn trạng thái đề nghị theo người xem', () => {
  expect(offerStatusLabel('PENDING', 'BUYER')).toBe('Đang chờ người bán');
  expect(offerStatusLabel('PENDING', 'SELLER')).toBe('Bạn chưa trả lời');
  expect(offerStatusLabel('ACCEPTED', 'BUYER')).toBe('Người bán đồng ý');
  expect(offerStatusLabel('DECLINED', 'SELLER')).toBe('Bạn đã từ chối');
  expect(offerStatusLabel('CLOSED', 'BUYER')).toBe('Đề nghị đã đóng');
});

it('mỗi mã lỗi một câu riêng', () => {
  const fail = (code: string) =>
    Object.assign(new Error('câu của server'), { name: 'ApiError', code });
  const codes = [
    'RESALE_OFFER_TOO_LOW',
    'RESALE_OFFER_LIMIT',
    'RESALE_OFFER_INVALID',
    'CHAT_READ_ONLY',
    'NOT_FOUND',
    'RESALE_OWN_LISTING',
    'RATE_LIMITED',
  ];
  expect(new Set(codes.map((code) => chatErrorMessage(fail(code)))).size).toBe(codes.length);
  expect(chatErrorMessage(fail('INTERNAL'))).toBe('câu của server');
  expect(chatErrorMessage('x')).toBe('Có lỗi xảy ra. Vui lòng thử lại.');
});

it('dòng xem trước ở danh sách chat', () => {
  const last = (body: string, senderSide: 'BUYER' | 'SELLER') => ({
    side: 'BUYER' as const,
    lastMessage: { body, senderSide, createdAt: at(1) },
  });
  expect(previewText(last('Còn không?', 'BUYER'))).toBe('Bạn: Còn không?');
  expect(previewText(last('Còn', 'SELLER'))).toBe('Còn');
  expect(previewText(last('', 'SELLER'))).toBe('Đề nghị giá');
  expect(previewText({ side: 'BUYER', lastMessage: null })).toBe('Chưa có tin nhắn');
});
