/**
 * Test luật thuần của chat và trả giá (brief M4a, M4b, M4c; spec mục 6.8, 6.9).
 */
import type { ResaleMessage, ResaleOffer, ResaleThread } from '@homecare/shared';
import {
  bumpThread,
  chatErrorMessage,
  mergeMessages,
  offerInputError,
  offerStatusLabel,
  pinOffer,
  previewText,
  quickOffers,
  rememberOffers,
  settlePending,
  timeline,
  withLatestOffers,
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

// Đường đi thật của hook: nhớ trạng thái theo id từ mọi nguồn, rồi mới vẽ thẻ.
const shown = (messages: ResaleMessage[], ...late: (ResaleOffer | null | undefined)[]) =>
  withLatestOffers(
    messages,
    rememberOffers(new Map(), [...messages.map((item) => item.offer), ...late]),
  );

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
  const next = shown(messages, { ...offer, status: 'ACCEPTED' });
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
  ] as const)('thẻ: đã %s thì bỏ sự kiện %s đến muộn', (current, late) => {
    const next = shown(card(current), { ...offer, status: late });
    expect(next[0].offer?.status).toBe(current);
  });

  it.each([
    ['PENDING', 'ACCEPTED'],
    ['PENDING', 'DECLINED'],
    ['PENDING', 'CLOSED'],
    ['ACCEPTED', 'CLOSED'],
  ] as const)('thẻ: vẫn đổi %s sang %s', (current, next) => {
    expect(shown(card(current), { ...offer, status: next })[0].offer?.status).toBe(next);
  });

  it.each(['DECLINED', 'CLOSED'] as const)(
    'tin thẻ PENDING đến muộn không lật lại %s',
    (current) => {
      const late = card('PENDING');
      const merged = shown(card(current), late[0].offer);
      expect(merged[0].offer?.status).toBe(current);
    },
  );

  // Phản hồi REST hoặc sự kiện cũ tới sau khi đề nghị đã đóng không được ghim lại nút trả lời.
  it('pinOffer: bản cũ ACCEPTED đến muộn không ghim lại đề nghị đã đóng', () => {
    const stale = { ...offer, status: 'ACCEPTED' as const };
    const known = knownAfter('CLOSED');
    expect(pinOffer({ ...thread('t1'), activeOffer: null }, stale, known)?.activeOffer).toBeNull();
    expect(pinOffer({ ...thread('t1'), activeOffer: stale }, stale, known)?.activeOffer).toBeNull();
  });

  it('pinOffer: đề nghị khác đã đóng thì giữ đề nghị đang ghim', () => {
    const pinned = { ...offer, id: 'offer-moi', status: 'PENDING' as const };
    const closed = { ...offer, status: 'CLOSED' as const };
    const known = rememberOffers(new Map(), [pinned, closed]);
    const next = pinOffer({ ...thread('t1'), activeOffer: pinned }, closed, known);
    expect(next?.activeOffer).toBe(pinned);
  });

  it('pinOffer: đề nghị mới được ghim, kể cả khi thẻ chưa về', () => {
    const known = rememberOffers(new Map(), [offer]);
    expect(pinOffer({ ...thread('t1'), activeOffer: null }, offer, known)?.activeOffer).toBe(offer);
    expect(pinOffer(null, offer, known)).toBeNull();
  });
});

// Trạng thái đã nhớ sau khi nhận lần lượt các sự kiện của cùng một đề nghị.
const knownAfter = (...statuses: ResaleOffer['status'][]) =>
  statuses.reduce<ReadonlyMap<string, ResaleOffer>>(
    (known, status) => rememberOffers(known, [{ ...offer, status }]),
    new Map(),
  );

// §6.9: trạng thái mới nhất nhớ theo id đề nghị, không phụ thuộc trang tin nhắn đã tải.
describe('nhớ trạng thái đề nghị (§6.9)', () => {
  const as = (status: ResaleOffer['status']): ResaleOffer => ({ ...offer, status });
  const card = (status: ResaleOffer['status']) => [message('a', 1, { offer: as(status) })];
  const empty = (): ResaleThread => ({ ...thread('t1'), activeOffer: null });

  it.each([
    [['PENDING', 'ACCEPTED'], 'ACCEPTED'],
    [['PENDING', 'DECLINED'], 'DECLINED'],
    [['PENDING', 'CLOSED'], 'CLOSED'],
    [['ACCEPTED', 'CLOSED'], 'CLOSED'],
    [['ACCEPTED', 'PENDING'], 'ACCEPTED'],
    [['CLOSED', 'PENDING'], 'CLOSED'],
    [['CLOSED', 'ACCEPTED'], 'CLOSED'],
    [['DECLINED', 'PENDING'], 'DECLINED'],
    [['DECLINED', 'ACCEPTED'], 'DECLINED'],
    [['CLOSED', 'ACCEPTED', 'PENDING'], 'CLOSED'],
    [['CLOSED', 'PENDING', 'ACCEPTED'], 'CLOSED'],
    [['ACCEPTED', 'CLOSED', 'PENDING'], 'CLOSED'],
    [['ACCEPTED', 'PENDING', 'CLOSED'], 'CLOSED'],
    [['PENDING', 'CLOSED', 'ACCEPTED'], 'CLOSED'],
  ] as const)('rememberOffers: nhận %j thì còn %s', (statuses, expected) => {
    expect(knownAfter(...statuses).get(offer.id)?.status).toBe(expected);
  });

  it('rememberOffers: bỏ qua null, undefined, nhớ riêng từng id và không sửa bản đồ cũ', () => {
    const before = knownAfter('PENDING');
    const other = { ...offer, id: 'o2' };
    const next = rememberOffers(before, [null, as('CLOSED'), undefined, other]);
    expect([...next.values()].map(({ id, status }) => [id, status])).toEqual([
      ['o1', 'CLOSED'],
      ['o2', 'PENDING'],
    ]);
    expect(before.get('o1')?.status).toBe('PENDING');
    expect(before.has('o2')).toBe(false);
  });

  it('withLatestOffers: thẻ tải lại bản cũ lấy trạng thái đã nhớ, tin khác giữ nguyên', () => {
    const messages = [...card('PENDING'), message('b', 2)];
    const next = withLatestOffers(messages, knownAfter('CLOSED'));
    expect(next[0].offer?.status).toBe('CLOSED');
    expect(next[1]).toEqual(messages[1]);
    expect(withLatestOffers(messages, new Map())).toEqual(messages);
  });

  it('thẻ chưa tải nhận CLOSED, tải lại, rồi ACCEPTED đến muộn: không ghim lại', () => {
    let known = rememberOffers(new Map(), [as('CLOSED')]);
    let pinned = pinOffer(empty(), as('CLOSED'), known);
    expect(pinned?.activeOffer).toBeNull();
    // Tải lại: REST không còn đề nghị đang mở, thẻ về theo trang tin nhắn.
    pinned = empty();
    known = rememberOffers(known, [as('ACCEPTED')]);
    expect(pinOffer(pinned, as('ACCEPTED'), known)?.activeOffer).toBeNull();
    expect(withLatestOffers(card('PENDING'), known)[0].offer?.status).toBe('CLOSED');
  });

  it('thẻ cũ PENDING, REST trả activeOffer ACCEPTED: thẻ và ghim cùng là ACCEPTED', () => {
    const known = rememberOffers(rememberOffers(new Map(), [as('PENDING')]), [as('ACCEPTED')]);
    const next = pinOffer({ ...empty(), activeOffer: as('ACCEPTED') }, as('ACCEPTED'), known);
    expect(next?.activeOffer?.status).toBe('ACCEPTED');
    expect(withLatestOffers(card('PENDING'), known)[0].offer?.status).toBe('ACCEPTED');
  });

  it('đề nghị B mới đang ghim không bị A cũ thay', () => {
    const b = { ...offer, id: 'o2', createdAt: at(3) };
    let known = rememberOffers(new Map(), [as('CLOSED'), b]);
    known = rememberOffers(known, [as('ACCEPTED')]);
    expect(pinOffer({ ...empty(), activeOffer: b }, as('ACCEPTED'), known)?.activeOffer).toEqual(b);
  });

  // Máy này chưa từng thấy A đóng, nên chỉ còn ngày tạo để biết A cũ hơn.
  it('A cũ còn ACCEPTED đến muộn không thay B mới hơn đang ghim', () => {
    const b = { ...offer, id: 'o2', createdAt: at(9) };
    const known = rememberOffers(new Map(), [b, as('ACCEPTED')]);
    expect(pinOffer({ ...empty(), activeOffer: b }, as('ACCEPTED'), known)?.activeOffer).toEqual(b);
  });

  it('ACCEPTED hợp lệ vẫn được ghim, rồi CLOSED thì gỡ', () => {
    let known = knownAfter('PENDING');
    let pinned = pinOffer(empty(), as('PENDING'), known);
    known = rememberOffers(known, [as('ACCEPTED')]);
    pinned = pinOffer(pinned, as('ACCEPTED'), known);
    expect(pinned?.activeOffer?.status).toBe('ACCEPTED');
    known = rememberOffers(known, [as('CLOSED')]);
    expect(pinOffer(pinned, as('CLOSED'), known)?.activeOffer).toBeNull();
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
