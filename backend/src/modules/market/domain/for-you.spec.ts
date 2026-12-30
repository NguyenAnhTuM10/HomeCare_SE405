/** Luật gợi ý: hai người khác hành vi thấy thứ tự khác nhau, và mỗi luật phụ có một ca riêng. */
import type { HomeCategory, MarketItemCard } from '@homecare/shared';
import {
  cartIntent,
  interestsOf,
  rankForYou,
  rankRelated,
  type Candidate,
  type Signal,
  type Viewer,
} from './for-you';

const now = new Date('2026-12-30T00:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
const item = (id: string, category: HomeCategory, more: Partial<Candidate> = {}): Candidate => ({
  ref: { kind: 'PRODUCT', id },
  title: id,
  ownerId: 'shop',
  category,
  price: 500_000,
  district: null,
  soldCount: 0,
  publishedAt: daysAgo(10).getTime(),
  ...more,
});
const signal = (type: Signal['type'], category: HomeCategory, more: Partial<Signal> = {}) => ({
  type,
  ref: { kind: 'PRODUCT' as const, id: `đã-${type}-${category}` },
  category,
  price: 500_000,
  count: 1,
  lastAt: daysAgo(1),
  ...more,
});
const viewer = (signals: Signal[] = [], more: Partial<Viewer> = {}): Viewer => ({
  signals,
  recentTitles: [],
  followingIds: new Set(),
  district: null,
  ...more,
});
const ids = (items: Candidate[], who: Viewer) =>
  rankForYou(items, who, now).map(({ ref }) => ref.id);

describe('rankForYou', () => {
  it('hai người quan tâm khác nhau thấy món đầu bảng khác nhau, kèm lý do', () => {
    const items = [item('bep', 'KITCHEN'), item('trang-tri', 'DECOR')];
    expect(rankForYou(items, viewer([signal('VIEW', 'KITCHEN')]), now)[0]).toEqual({
      ref: { kind: 'PRODUCT', id: 'bep' },
      reason: 'INTEREST',
      about: null,
    });
    expect(ids(items, viewer([signal('LIKE', 'DECOR')]))[0]).toBe('trang-tri');
  });

  it('người mới chưa có tín hiệu: món bán chạy và mới đăng lên trước', () => {
    const items = [
      item('thuong', 'DECOR'),
      item('ban-chay', 'KITCHEN', { soldCount: 3000 }),
      item('moi', 'CLEANING', { publishedAt: now.getTime() }),
    ];
    const picks = rankForYou(items, viewer(), now);
    expect(picks.map(({ ref, reason }) => [ref.id, reason])).toEqual([
      ['ban-chay', 'POPULAR'],
      ['moi', 'NEW'],
      ['thuong', 'NEW'],
    ]);
  });

  it('cùng loại thì món gần tầm giá hay xem đứng trước', () => {
    const items = [item('dat', 'DECOR', { price: 5_000_000 }), item('vua', 'DECOR')];
    expect(ids(items, viewer([signal('CART', 'DECOR')]))).toEqual(['vua', 'dat']);
  });

  it('ưu tiên người bán đang theo dõi và hàng cùng quận', () => {
    const items = [
      item('thuong', 'DECOR'),
      item('gan', 'CLEANING', { district: 'Quận 1' }),
      item('theo-doi', 'KITCHEN', { ownerId: 'ban-be' }),
    ];
    const who = viewer([], { followingIds: new Set(['ban-be']), district: 'Quận 1' });
    expect(ids(items, who)).toEqual(['theo-doi', 'gan', 'thuong']);
  });

  it('vừa mua máy giặt thì thôi gợi ý máy giặt, mua đồ bếp thì vẫn gợi ý đồ bếp', () => {
    const signals = [signal('VIEW', 'WASHER', { count: 3 }), signal('PURCHASE', 'WASHER')];
    expect(interestsOf(signals, now).size).toBe(0);
    expect(interestsOf([signal('PURCHASE', 'KITCHEN')], now).get('KITCHEN')?.share).toBe(1);
    const bought = item(signals[1].ref.id, 'WASHER');
    expect(ids([bought], viewer(signals))).toEqual([]);
  });

  it('món giống món vừa xem đứng trước món cùng loại khác, nói rõ giống món nào', () => {
    const items = [
      item('a', 'SMALL_ELECTRIC', { title: 'Quạt đứng DC 7 cánh' }),
      item('b', 'SMALL_ELECTRIC', { title: 'Máy hút bụi cầm tay Lumi V1' }),
    ];
    const who = viewer([signal('VIEW', 'SMALL_ELECTRIC')], {
      recentTitles: ['Robot hút bụi lau nhà Lumi R2'],
    });
    expect(rankForYou(items, who, now)[0]).toMatchObject({
      ref: { id: 'b' },
      reason: 'SIMILAR',
      about: 'Robot hút bụi lau nhà Lumi R2',
    });
  });

  it('bấm không quan tâm thì mất món đó và loại đó tụt xuống', () => {
    const items = [item('bep-1', 'KITCHEN'), item('bep-2', 'KITCHEN'), item('den', 'DECOR')];
    const views = [signal('VIEW', 'KITCHEN', { count: 2 }), signal('VIEW', 'DECOR')];
    expect(ids(items, viewer(views))[0]).toBe('bep-1');
    const hide = signal('HIDE', 'KITCHEN', { ref: items[0].ref });
    expect(ids(items, viewer([...views, hide]))).toEqual(['den', 'bep-2']);
  });

  it('thích bài viết về cây cảnh cũng làm Chợ đưa đồ trang trí lên', () => {
    const liked = signal('LIKE', 'DECOR', { ref: { kind: 'POST', id: 'bai' }, price: 0 });
    expect(ids([item('bep', 'KITCHEN'), item('den', 'DECOR')], viewer([liked]))[0]).toBe('den');
  });

  it('sở thích cũ nhạt dần', () => {
    const signals = [
      signal('VIEW', 'DECOR', { count: 3, lastAt: daysAgo(60) }),
      signal('VIEW', 'KITCHEN'),
    ];
    const interests = interestsOf(signals, now);
    expect(interests.get('KITCHEN')!.share).toBe(1);
    expect(interests.get('DECOR')!.share).toBeLessThan(0.5);
  });

  it('không để một loại chiếm hết màn hình, và có chỗ cho món ngoài sở thích', () => {
    const items = [
      ...Array.from({ length: 6 }, (_, i) => item(`bep-${i}`, 'KITCHEN')),
      ...Array.from({ length: 3 }, (_, i) => item(`trang-tri-${i}`, 'DECOR')),
      ...Array.from({ length: 3 }, (_, i) => item(`ve-sinh-${i}`, 'CLEANING')),
    ];
    const order = ids(items, viewer([signal('CART', 'KITCHEN'), signal('VIEW', 'DECOR')]));
    expect(order).toHaveLength(12);
    expect(order.slice(0, 4).filter((id) => id.startsWith('bep'))).toHaveLength(2);
    expect(order[4]).toMatch(/^ve-sinh/);
  });
});

describe('cartIntent', () => {
  const cart = (id: string, more: Partial<Signal> = {}) =>
    signal('CART', 'KITCHEN', { ref: { kind: 'PRODUCT', id }, ...more });
  const on = (type: Signal['type'], id: string) =>
    signal(type, 'KITCHEN', { ref: { kind: 'PRODUCT', id } });

  it('chỉ món thêm giỏ trong ba ngày mà chưa mua, chưa bỏ qua; mới nhất trước, tối đa mười', () => {
    const signals = [
      cart('cu', { lastAt: daysAgo(2) }),
      cart('moi', { lastAt: daysAgo(0.1) }),
      cart('da-mua'),
      on('PURCHASE', 'da-mua'),
      cart('bo-qua'),
      on('HIDE', 'bo-qua'),
      cart('qua-han', { lastAt: daysAgo(3.1) }),
    ];
    expect(cartIntent(signals, now).map(({ id }) => id)).toEqual(['moi', 'cu']);
    const many = Array.from({ length: 12 }, (_, i) => cart(`${i}`));
    expect(cartIntent(many, now)).toHaveLength(10);
  });
});

describe('rankRelated', () => {
  const card = (id: string, title: string, more: Partial<MarketItemCard> = {}): MarketItemCard => ({
    ref: { kind: 'PRODUCT', id },
    availability: 'AVAILABLE',
    title,
    category: 'KITCHEN',
    price: 500_000,
    priceMax: 500_000,
    photoPath: null,
    badge: null,
    seller: null,
    district: null,
    commissionPercent: 0,
    soldCount: 0,
    isMine: false,
    ...more,
  });
  const base = card('goc', 'Chảo chống dính sâu lòng');

  it('giống tên trước, rồi gần giá, rồi bán chạy; bỏ chính nó, của mình, hết hàng và khác loại', () => {
    const items = [
      base,
      card('dat', 'Hũ gia vị', { price: 5_000_000, soldCount: 900 }),
      card('gan-it', 'Khay gỗ', { soldCount: 1 }),
      card('gan-chay', 'Kệ chén', { soldCount: 50 }),
      card('giong', 'Chảo chống dính 24 cm', { price: 2_000_000 }),
      card('cua-toi', 'Chảo chống dính', { isMine: true }),
      card('het', 'Chảo chống dính', { availability: 'SOLD' }),
      card('khac', 'Chảo chống dính', { category: 'DECOR' }),
    ];
    expect(rankRelated(base, items).map(({ ref }) => ref.id)).toEqual([
      'giong',
      'gan-chay',
      'gan-it',
      'dat',
    ]);
    const many = Array.from({ length: 15 }, (_, i) => card(`${i}`, `Món ${i}`));
    expect(rankRelated(base, many)).toHaveLength(10);
    expect(rankRelated({ ...base, category: null }, items)).toEqual([]);
  });
});
