/** Bảng tin cá nhân hóa: mỗi luật một ca, và hai người khác nhau thấy thứ tự khác nhau. */
import { rankFeed, type FeedCandidate, type FeedViewer } from './feed-policy';

const now = new Date('2026-12-30T12:00:00Z');
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const post = (id: string, more: Partial<FeedCandidate> = {}): FeedCandidate => ({
  id,
  authorId: `tác-giả-${id}`,
  topic: 'DAILY',
  category: null,
  selling: false,
  likes: 5,
  comments: 0,
  createdAt: hoursAgo(10),
  ...more,
});
const viewer = (more: Partial<FeedViewer> = {}): FeedViewer => ({
  id: 'tôi',
  followingIds: new Set(),
  friendIds: new Set(),
  likedByFollowing: new Map(),
  interests: new Map(),
  authors: new Map(),
  topics: new Map(),
  seen: new Set(),
  avoided: new Set(),
  ...more,
});
const ids = (posts: FeedCandidate[], who: FeedViewer) =>
  rankFeed(posts, who, now).map(({ id }) => id);

describe('rankFeed', () => {
  it('bạn bè, người theo dõi, rồi bài được người mình theo dõi thích, kèm lý do', () => {
    const posts = [post('lạ'), post('được-thích'), post('theo-dõi'), post('bạn')];
    const who = viewer({
      followingIds: new Set(['tác-giả-theo-dõi', 'tác-giả-bạn']),
      friendIds: new Set(['tác-giả-bạn']),
      likedByFollowing: new Map([['được-thích', 2]]),
    });
    expect(rankFeed(posts, who, now).map(({ id, reason }) => [id, reason?.code])).toEqual([
      ['bạn', 'FRIEND'],
      ['theo-dõi', 'FOLLOWING'],
      ['được-thích', 'FRIENDS_LIKED'],
      ['lạ', undefined],
    ]);
  });

  it('hai người quan tâm khác nhau thấy bài đầu khác nhau', () => {
    const posts = [post('bếp', { category: 'KITCHEN' }), post('cây', { category: 'DECOR' })];
    const cook = viewer({ interests: new Map([['KITCHEN', 1]]) });
    const planter = viewer({ interests: new Map([['DECOR', 1]]) });
    expect(rankFeed(posts, cook, now)[0]).toEqual({
      id: 'bếp',
      reason: { code: 'INTEREST', category: 'KITCHEN' },
    });
    expect(ids(posts, planter)[0]).toBe('cây');
  });

  it('đúng sở thích đứng trước bài của bạn bè', () => {
    const posts = [post('bạn', { likes: 40 }), post('bếp', { category: 'KITCHEN' })];
    const known = new Set(['tác-giả-bạn']);
    // Kể cả khi đó chỉ là sở thích phụ, còn bài bạn bè thì được người quen thích nhiều.
    const likedByFollowing = new Map([['bạn', 5]]);
    const interests = new Map([['KITCHEN' as const, 0.25]]);
    expect(
      ids(posts, viewer({ followingIds: known, friendIds: known, interests, likedByFollowing })),
    ).toEqual(['bếp', 'bạn']);
  });

  it('người mới: bài sôi nổi và mới lên trước, không gán lý do', () => {
    const posts = [
      post('cũ', { createdAt: hoursAgo(200) }),
      post('đông', { likes: 60, comments: 10 }),
      post('mới', { createdAt: now }),
    ];
    const picks = rankFeed(posts, viewer(), now);
    expect(picks.map(({ id }) => id)).toEqual(['đông', 'mới', 'cũ']);
    expect(picks.every(({ reason }) => reason === null)).toBe(true);
  });

  it('bài đã xem nhường chỗ, kể cả của bạn bè', () => {
    const who = viewer({
      followingIds: new Set(['tác-giả-bạn']),
      friendIds: new Set(['tác-giả-bạn']),
      seen: new Set(['bạn']),
    });
    expect(ids([post('bạn'), post('chưa-xem')], who)).toEqual(['chưa-xem', 'bạn']);
  });

  it('quảng cáo cách nhau ít nhất ba bài, và quảng cáo đúng sở thích được chọn trước', () => {
    const posts = [
      post('qc-lạ', { selling: true, category: 'WASHER', likes: 60 }),
      post('qc-hợp', { selling: true, category: 'KITCHEN' }),
      ...Array.from({ length: 6 }, (_, i) => post(`thường-${i}`)),
    ];
    const order = ids(posts, viewer({ interests: new Map([['KITCHEN', 1]]) }));
    const fit = order.indexOf('qc-hợp');
    expect(fit).toBeLessThan(order.indexOf('qc-lạ'));
    expect(order.indexOf('qc-lạ') - fit).toBeGreaterThanOrEqual(4);
  });

  it('hết bài thường thì không dồn quảng cáo lạ thành một tràng', () => {
    const posts = [
      ...Array.from({ length: 8 }, (_, i) => post(`thường-${i}`)),
      ...Array.from({ length: 6 }, (_, i) => post(`qc-${i}`, { selling: true })),
    ];
    const order = ids(posts, viewer());
    expect(order.map((id) => (id.startsWith('qc') ? 'x' : '.')).join('')).toBe('....x....x');
  });

  it('mở ra không gặp ngay quảng cáo dù rất hợp sở thích', () => {
    const posts = [post('qc', { selling: true, category: 'KITCHEN' }), post('a'), post('b')];
    expect(ids(posts, viewer({ interests: new Map([['KITCHEN', 1]]) }))[2]).toBe('qc');
  });

  it('người quen không chiếm hết chỗ khi còn bài khác', () => {
    const friends = Array.from({ length: 6 }, (_, i) => post(`bạn-${i}`));
    const others = Array.from({ length: 6 }, (_, i) => post(`khác-${i}`));
    const known = new Set(friends.map(({ authorId }) => authorId));
    const order = ids([...friends, ...others], viewer({ followingIds: known, friendIds: known }));
    expect(order.slice(0, 8).filter((id) => id.startsWith('bạn'))).toHaveLength(4);
  });

  it('không dồn bài của một người, và không quan tâm thì tác giả đó tụt xuống', () => {
    const posts = [
      post('a1', { authorId: 'a', likes: 60 }),
      post('a2', { authorId: 'a', likes: 60 }),
      post('b', { authorId: 'b' }),
      post('c', { authorId: 'c' }),
    ];
    const order = ids(posts, viewer());
    expect(order[0]).toBe('a1');
    expect(order[3]).toBe('a2');
    expect(ids(posts, viewer({ avoided: new Set(['a']) }))[0]).toBe('b');
  });

  it('bài mình vừa đăng ghim đầu, bài cũ của mình thì không chen vào', () => {
    const posts = [
      post('khác'),
      post('vừa-đăng', { authorId: 'tôi', createdAt: hoursAgo(0.2) }),
      post('hôm-qua', { authorId: 'tôi', createdAt: hoursAgo(24) }),
    ];
    expect(ids(posts, viewer())).toEqual(['vừa-đăng', 'khác']);
  });
});
