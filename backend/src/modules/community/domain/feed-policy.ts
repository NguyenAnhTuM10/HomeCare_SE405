/**
 * Luật thuần của bảng tin "Dành cho bạn" (docs/specs/community.md mục 6): chấm điểm từng bài theo quan hệ, sở thích và
 * độ sôi nổi, rồi trộn để bạn bè, chủ đề quan tâm và bài lạ xen kẽ, quảng cáo luôn là thiểu số.
 */
import type { CommunityTopic, HomeCategory, PostReason } from '@homecare/shared';

const HOUR_MS = 3_600_000;

export type FeedCandidate = {
  id: string;
  authorId: string;
  topic: CommunityTopic;
  category: HomeCategory | null;
  /** Bài gắn một món đang bán. */
  selling: boolean;
  /** Khóa món gắn kèm khi đang mua được và không phải của người xem, để so với giỏ. */
  itemKey: string | null;
  /** Phần trăm video mỗi người đã xem; bài chữ thì rỗng. */
  watched: number[];
  likes: number;
  comments: number;
  createdAt: Date;
};
export type FeedViewer = {
  id: string;
  followingIds: Set<string>;
  friendIds: Set<string>;
  /** Bài được bao nhiêu người mình theo dõi thích. */
  likedByFollowing: Map<string, number>;
  interests: Map<HomeCategory, number>;
  /** Số lần đã thích hoặc bình luận theo tác giả và theo loại bài. */
  authors: Map<string, number>;
  topics: Map<CommunityTopic, number>;
  seen: Set<string>;
  /** Tác giả của các bài đã bấm "Không quan tâm". */
  avoided: Set<string>;
  /** Món đang nằm trong ý định mua: vừa thêm giỏ, chưa mua. */
  cart: { key: string; category: HomeCategory }[];
};
export type FeedPick = { id: string; reason: PostReason | null };

/** Lead chốt 30/12: sở thích đứng trên bạn bè. */
const POINTS = {
  friend: 28,
  following: 20,
  likedByFollowing: 14,
  interest: 50,
  author: 12,
  topic: 8,
  popular: 14,
  fresh: 16,
  quality: 10,
  // Đang định mua là tín hiệu mạnh nhất, đứng trên cả sở thích.
  cartItem: 60,
  cartSimilar: 35,
};
/** Chưa đủ người xem thì tỷ lệ xem hết chưa nói lên gì. */
const QUALITY_VIEWERS = 3;
/** Bằng một phần năm loại quan tâm nhất trở lên thì coi là sở thích, dưới đó là xem lướt. */
const CLEAR_INTEREST = 0.2;
const SEEN_PENALTY = 45;
const AVOIDED_PENALTY = 25;
/** Bài bán hàng mà người xem không quan tâm loại đó, cũng không quen người đăng. */
const COLD_AD_PENALTY = 20;
const HALF_LIFE_HOURS = 48;
/** Lý do cá nhân phải đủ nặng mới ghi ra, kẻo bài nào cũng mang một nhãn gượng gạo. */
const REASON_AT = 5;
/** Bài của mình vừa đăng thì ghim đầu một giờ để thấy ngay là đã lên. */
const OWN_FIRST_MS = HOUR_MS;
/**
 * Bốn bài liền nhau: tối đa một bài bán hàng, hai bài cùng loại hàng, hai bài của người quen. Ba bài liền nhau không
 * trùng tác giả. Qua bốn bài thường thì tới một bài bán hàng hợp nhất, để quảng cáo rải đều chứ không dồn về cuối.
 */
const WINDOW = 4;
const AUTHOR_GAP = 3;
const EXPLORE_EVERY = 5;
const MIN_LENGTH = 5;
const SHORT_FEED = 10;
/** Mở bảng tin ra không gặp ngay quảng cáo. */
const AD_FROM = 2;
/** Bài theo giỏ được đứng từ vị trí thứ hai và cứ ba bài một bài, vì đúng thứ người xem đang tìm. */
const CART_FROM = 1;
const CART_WINDOW = 3;

type Scored = FeedCandidate & {
  known: boolean;
  cold: boolean;
  cart: 'CART_ITEM' | 'CART_SIMILAR' | null;
  score: number;
  reason: PostReason | null;
};

/** Bài gắn đúng món trong giỏ, hoặc món khác cùng loại hàng với món trong giỏ. */
function cartMatch(post: FeedCandidate, viewer: FeedViewer): Scored['cart'] {
  if (!post.itemKey) return null;
  if (viewer.cart.some(({ key }) => key === post.itemKey)) return 'CART_ITEM';
  return viewer.cart.some(({ category }) => category === post.category) ? 'CART_SIMILAR' : null;
}

function scoreOf(post: FeedCandidate, viewer: FeedViewer, now: Date): Scored {
  const known = viewer.followingIds.has(post.authorId);
  const share = (post.category && viewer.interests.get(post.category)) || 0;
  // Quan hệ lấy một mức cao nhất, không cộng dồn: bài bạn bè mà ai cũng thích vẫn không vượt được đúng sở thích.
  const social: [PostReason['code'], number][] = [
    ['FRIEND', viewer.friendIds.has(post.authorId) ? POINTS.friend : 0],
    ['FOLLOWING', known ? POINTS.following : 0],
    [
      'FRIENDS_LIKED',
      POINTS.likedByFollowing * Math.min(1, (viewer.likedByFollowing.get(post.id) ?? 0) / 2),
    ],
    ['AUTHOR', POINTS.author * Math.min(1, (viewer.authors.get(post.authorId) ?? 0) / 3)],
  ];
  const personal: [PostReason['code'], number][] = [
    // Không chỉ loại được quan tâm nhất: sở thích nào đủ rõ cũng phải hơn được điểm bạn bè.
    ['INTEREST', share >= CLEAR_INTEREST ? POINTS.interest * (0.7 + 0.3 * share) : 0],
    social.reduce((best, part) => (part[1] > best[1] ? part : best)),
    ['TOPIC', POINTS.topic * Math.min(1, (viewer.topics.get(post.topic) ?? 0) / 4)],
  ];
  const [code, most] = personal.reduce((best, part) => (part[1] > best[1] ? part : best));
  const hours = Math.max(0, now.getTime() - post.createdAt.getTime()) / HOUR_MS;
  const popular = Math.min(1, Math.log1p(post.likes + 2 * post.comments) / Math.log1p(80));
  let score =
    personal.reduce((sum, [, points]) => sum + points, 0) +
    POINTS.popular * popular +
    POINTS.fresh * 0.5 ** (hours / HALF_LIFE_HOURS);
  if (post.watched.length >= QUALITY_VIEWERS) {
    const average = post.watched.reduce((sum, percent) => sum + percent, 0) / post.watched.length;
    score += (POINTS.quality * average) / 100;
  }
  const cart = cartMatch(post, viewer);
  if (cart) score += cart === 'CART_ITEM' ? POINTS.cartItem : POINTS.cartSimilar;
  if (viewer.seen.has(post.id)) score -= SEEN_PENALTY;
  if (viewer.avoided.has(post.authorId)) score -= AVOIDED_PENALTY;
  const cold = post.selling && !cart && !known && share < CLEAR_INTEREST;
  if (cold) score -= COLD_AD_PENALTY;
  let reason: PostReason | null = null;
  if (cart) reason = { code: cart, category: post.category };
  else if (most >= REASON_AT)
    reason = { code, category: code === 'INTEREST' ? post.category : null };
  return { ...post, known, cold, cart, score, reason };
}

export function rankFeed(posts: FeedCandidate[], viewer: FeedViewer, now: Date): FeedPick[] {
  const mine = posts
    .filter((post) => post.authorId === viewer.id)
    .filter(({ createdAt }) => now.getTime() - createdAt.getTime() < OWN_FIRST_MS)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const left = posts
    .filter((post) => post.authorId !== viewer.id)
    .map((post) => scoreOf(post, viewer, now))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  // Còn bài thường để xen thì không bao giờ để hai bài bán liền nhau.
  const mixed = left.some(({ selling }) => !selling);
  const picked: Scored[] = [];
  while (left.length) {
    const recent = picked.slice(1 - WINDOW);
    const ad = (post: Scored) => {
      const [from, window] = post.cart ? [CART_FROM, CART_WINDOW] : [AD_FROM, WINDOW];
      return (
        post.selling &&
        (picked.length < from || picked.slice(1 - window).some(({ selling }) => selling))
      );
    };
    const adjacent = (post: Scored) => mixed && post.selling && !!picked.at(-1)?.selling;
    const sameAuthor = (post: Scored) =>
      picked.slice(1 - AUTHOR_GAP).some(({ authorId }) => authorId === post.authorId);
    const crowded = (post: Scored) =>
      post.category !== null &&
      recent.filter(({ category }) => category === post.category).length >= 2;
    const circle = (post: Scored) => post.known && recent.filter(({ known }) => known).length >= 2;
    const tidy = (post: Scored) => !ad(post) && !sameAuthor(post) && !crowded(post);
    const fits = (post: Scored) => tidy(post) && !circle(post);
    const adDue = picked.length >= WINDOW && !picked.slice(-WINDOW).some(({ selling }) => selling);
    const fresh = (post: Scored) => fits(post) && !post.reason && !viewer.seen.has(post.id);
    const tries: ((post: Scored) => boolean)[] = [
      ...(adDue ? [(post: Scored) => post.selling && fits(post)] : []),
      // Mỗi năm bài có một bài ngoài vòng quen thuộc, để gặp người mới và chủ đề mới.
      ...((picked.length + 1) % EXPLORE_EVERY === 0 ? [fresh] : []),
      fits,
      // Hết lựa chọn đẹp thì bỏ dần từng luật; luật quảng cáo giữ tới cuối.
      tidy,
      (post) => !ad(post) && !sameAuthor(post),
      (post) => !ad(post),
      // Chỉ còn quảng cáo: đưa tiếp loại hợp người xem, còn quảng cáo lạ thì thôi, trừ khi bảng tin quá ngắn.
      (post) => !adjacent(post) && (!post.cold || picked.length < MIN_LENGTH),
      // Hết hẳn bài thường để xen mà danh sách còn ngắn: bài đúng món đang định mua thì vẫn đưa ra, không bỏ phí.
      (post) => post.cart !== null && picked.length < SHORT_FEED,
    ];
    const index = tries.map((rule) => left.findIndex(rule)).find((found) => found >= 0);
    if (index === undefined) break;
    picked.push(...left.splice(index, 1));
  }
  return [
    ...mine.map(({ id }) => ({ id, reason: null })),
    ...picked.map(({ id, reason }) => ({ id, reason })),
  ];
}
