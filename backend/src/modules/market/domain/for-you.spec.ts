/** Luật gợi ý: hai người khác hành vi thấy thứ tự khác nhau, và mỗi luật phụ có một ca riêng. */
import type { HomeCategory, MarketItemCard } from '@homecare/shared';
import {
  cartIntent,
  interestsOf,
  rankForYou,
  rankRelated,
  type Candidate,
  type Signal,
  type Touched,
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
  touched: [],
  followingIds: new Set(),
  district: null,
  ...more,
});
const touched = (title: string, category: HomeCategory, more: Partial<Touched> = {}): Touched => ({
  key: `PRODUCT:đã-${title}`,
  title,
  category,
  price: 500_000,
  inCart: false,
  ...more,
});
const ids = (items: Candidate[], who: Viewer) =>
  rankForYou(items, who, now).map(({ ref }) => ref.id);

describe('rankForYou', () => {
  it('hai người quan tâm khác nhau thấy món đầu bảng khác nhau', () => {
    const items = [item('bep', 'KITCHEN'), item('trang-tri', 'DECOR')];
    expect(ids(items, viewer([signal('VIEW', 'KITCHEN')]))[0]).toBe('bep');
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

  it('cùng loại món thì món gần giá đứng trước', () => {
    const items = [
      item('dat', 'DECOR', { title: 'Đèn chùm', price: 5_000_000 }),
      item('vua', 'DECOR', { title: 'Đèn bàn' }),
    ];
    const who = viewer([], { touched: [touched('Đèn ngủ', 'DECOR')] });
    expect(ids(items, who)).toEqual(['vua', 'dat']);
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

  const shop = [
    item('chao', 'KITCHEN', { title: 'Chảo chống dính 28 cm', soldCount: 2000 }),
    item('dao', 'KITCHEN', { title: 'Bộ dao thép 5 món', soldCount: 2000 }),
    item('noi-gang', 'KITCHEN', { title: 'Nồi gang tráng men' }),
    item('noi-com', 'KITCHEN', { title: 'Nồi cơm điện 1,8 lít' }),
    item('noi-chien', 'KITCHEN', { title: 'Nồi chiên không dầu' }),
    item('ghe-an', 'FURNITURE', { title: 'Cặp ghế ăn bọc nệm' }),
    item('ghe-banh', 'FURNITURE', { title: 'Ghế bành nhung vàng' }),
    item('sofa', 'FURNITURE', { title: 'Sofa vải xám', soldCount: 2000 }),
  ];
  const inCart = (id: string, title: string, category: HomeCategory) =>
    touched(title, category, { key: `PRODUCT:${id}`, inCart: true });

  it('thêm nồi vào giỏ thì các nồi khác lên đầu hết, chảo và dao cùng nhóm đồ bếp không được kéo theo', () => {
    const who = viewer([signal('CART', 'KITCHEN')], {
      touched: [inCart('noi-gang', 'Nồi gang tráng men', 'KITCHEN')],
    });
    const picks = rankForYou(shop, who, now);
    expect(
      picks
        .slice(0, 2)
        .map(({ ref }) => ref.id)
        .sort(),
    ).toEqual(['noi-chien', 'noi-com']);
    expect(picks[0]).toMatchObject({ reason: 'SIMILAR', about: 'Nồi gang tráng men' });
    expect(picks.slice(2).every(({ reason }) => !['SIMILAR', 'INTEREST'].includes(reason))).toBe(
      true,
    );
    // Dao, chảo không đứng trước sofa bán chạy ngang nhau chỉ vì cùng là đồ bếp.
    const [knife, sofa] = ['dao', 'sofa'].map((id) => item(id, 'KITCHEN', { title: id }));
    const fair = [knife, { ...sofa, category: 'FURNITURE' as const, soldCount: 5 }];
    expect(ids(fair, who)[0]).toBe('sofa');
    // Món đã trong giỏ thì không mời lại.
    expect(picks.map(({ ref }) => ref.id)).not.toContain('noi-gang');
  });

  it('thêm ghế sau nồi thì ghế đứng trước, rồi tới nồi, không có sofa', () => {
    const who = viewer([], {
      touched: [
        inCart('ghe-banh', 'Ghế bành nhung vàng', 'FURNITURE'),
        inCart('noi-gang', 'Nồi gang tráng men', 'KITCHEN'),
      ],
    });
    const order = ids(shop, who);
    expect(order[0]).toBe('ghe-an');
    expect(order.slice(1, 3).sort()).toEqual(['noi-chien', 'noi-com']);
  });

  it('chỉ mới xem ghế thì ghế khác vẫn lên trước, nhưng nhường cho món cùng loại với giỏ', () => {
    const seen = touched('Ghế gỗ', 'FURNITURE');
    expect(
      ids(shop, viewer([], { touched: [seen] }))
        .slice(0, 2)
        .sort(),
    ).toEqual(['ghe-an', 'ghe-banh']);
    const both = [inCart('noi-gang', 'Nồi gang tráng men', 'KITCHEN'), seen];
    expect(ids(shop, viewer([], { touched: both }))[0]).toMatch(/^noi/);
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

  it('còn chảo khác thì chỉ đưa chảo', () => {
    const items = [
      card('chao', 'Chảo chống dính 24 cm', { price: 2_000_000 }),
      card('hu', 'Hũ gia vị', { soldCount: 900 }),
    ];
    expect(rankRelated(base, items).map(({ ref }) => ref.id)).toEqual(['chao']);
  });

  it('hết món cùng loại thì lấy cả nhóm hàng: gần giá, rồi bán chạy; bỏ chính nó, của mình, hết hàng và khác loại', () => {
    const items = [
      base,
      card('dat', 'Hũ gia vị', { price: 5_000_000, soldCount: 900 }),
      card('gan-it', 'Khay gỗ', { soldCount: 1 }),
      card('gan-chay', 'Kệ chén', { soldCount: 50 }),
      card('cua-toi', 'Chảo chống dính', { isMine: true }),
      card('het', 'Chảo chống dính', { availability: 'SOLD' }),
      card('khac', 'Chảo chống dính', { category: 'DECOR' }),
    ];
    expect(rankRelated(base, items).map(({ ref }) => ref.id)).toEqual([
      'gan-chay',
      'gan-it',
      'dat',
    ]);
    const many = Array.from({ length: 15 }, (_, i) => card(`${i}`, `Món ${i}`));
    expect(rankRelated(base, many)).toHaveLength(10);
    expect(rankRelated({ ...base, category: null }, items)).toEqual([]);
  });
});
