/**
 * Luật thuần của "Dành cho bạn" (docs/specs/market.md mục 8): từ những gì một người đã xem, thích, thêm giỏ, mua thì ra
 * họ quan tâm loại hàng nào ở tầm giá nào, rồi chấm điểm từng món và trộn cho đa dạng.
 * Lọc theo nội dung (content-based) nên chạy tốt cả khi còn ít người dùng, và giải thích được vì sao thấy một món.
 */
import {
  isInspectedCategory,
  itemRefKey,
  type ForYouReason,
  type HomeCategory,
  type ItemRef,
  type MarketItemCard,
} from '@homecare/shared';

const DAY_MS = 86_400_000;

export type SignalType =
  'SEARCH' | 'VIEW' | 'LIKE' | 'COMMENT' | 'CART' | 'PURCHASE' | 'HIDE' | 'FINISH';
/** Món trên Chợ, hoặc bài viết nói về một loại hàng. */
export type SignalRef = { kind: ItemRef['kind'] | 'POST'; id: string };
export type Signal = {
  type: SignalType;
  ref: SignalRef;
  category: HomeCategory | null;
  /** 0 khi là bài viết, không tính vào tầm giá. */
  price: number;
  count: number;
  lastAt: Date;
};
export type Viewer = {
  signals: Signal[];
  /** Tên các món vừa xem, thích hoặc thêm giỏ, mới nhất trước. */
  recentTitles: string[];
  followingIds: Set<string>;
  district: string | null;
};
export type Candidate = {
  title: string;
  ref: ItemRef;
  ownerId: string;
  category: HomeCategory;
  price: number;
  district: string | null;
  soldCount: number;
  publishedAt: number;
};
export type Pick = { ref: ItemRef; reason: ForYouReason; about: string | null };

/** Càng gần quyết định mua thì càng nặng. */
const SIGNAL_WEIGHT: Record<SignalType, number> = {
  SEARCH: 0.5,
  VIEW: 1,
  LIKE: 2,
  COMMENT: 2,
  CART: 4,
  PURCHASE: 5,
  // Bấm "Không quan tâm": món đó biến mất và cả loại hàng bớt điểm.
  HIDE: -3,
  // Xem từ 80% một video: cộng thêm trên VIEW nên nặng gấp đôi một lượt xem.
  FINISH: 2,
};
/** Xem đi xem lại một món không được lấn át mọi thứ khác. */
const MAX_REPEAT = 3;
const HALF_LIFE_DAYS = 14;
export const SIGNAL_DAYS = 90;

const POINTS = {
  interest: 40,
  similar: 20,
  price: 15,
  following: 15,
  nearby: 10,
  popular: 10,
  fresh: 10,
};
/** Bán chừng này món thì đủ điểm bán chạy; thang log nên 50 và 500 vẫn khác nhau rõ. */
const POPULAR_AT = 2000;
/** Đã xem nhiều lần mà không mua thì nhường chỗ cho món khác. */
const SEEN_PENALTY = 10;
/** Trong 4 món liền nhau tối đa 2 món cùng loại; cứ 5 món có 1 món ngoài sở thích, để không bị nhốt trong một loại. */
const WINDOW = 4;
const MAX_IN_WINDOW = 2;
const EXPLORE_EVERY = 5;

/** `price` trống khi mới chỉ biết loại hàng qua bài viết. */
export type Interest = { share: number; price: number | null };

const decay = (days: number) => 0.5 ** (Math.max(0, days) / HALF_LIFE_DAYS);

/** Mức quan tâm từng loại hàng, loại cao nhất là 1, kèm giá trung bình (theo thang log) hay xem. */
export function interestsOf(signals: Signal[], now: Date): Map<HomeCategory, Interest> {
  const sums = new Map<HomeCategory, { weight: number; priced: number; logPrice: number }>();
  for (const { type, category, price, count, lastAt } of signals) {
    if (!category) continue;
    const age = (now.getTime() - lastAt.getTime()) / DAY_MS;
    const weight = SIGNAL_WEIGHT[type] * Math.min(count, MAX_REPEAT) * decay(age);
    const sum = sums.get(category) ?? { weight: 0, priced: 0, logPrice: 0 };
    sum.weight += weight;
    if (price > 0 && weight > 0) {
      sum.priced += weight;
      sum.logPrice += weight * Math.log(price);
    }
    sums.set(category, sum);
  }
  // Vừa mua máy giặt, tủ lạnh, máy lạnh thì không cần cái thứ hai: thôi gợi ý loại đó.
  for (const { type, category } of signals)
    if (type === 'PURCHASE' && category && isInspectedCategory(category)) sums.delete(category);
  const top = Math.max(0, ...[...sums.values()].map(({ weight }) => weight));
  return new Map(
    [...sums]
      .filter(([, { weight }]) => weight > 0)
      .map(([category, { weight, priced, logPrice }]) => [
        category,
        { share: weight / top, price: priced ? Math.exp(logPrice / priced) : null },
      ]),
  );
}

export const topCategories = (interests: Map<HomeCategory, Interest>, count: number) =>
  [...interests]
    .sort(([, a], [, b]) => b.share - a.share)
    .slice(0, count)
    .map(([category]) => category);

/** Chữ xuất hiện ở đủ loại món nên trùng nhau không nói lên điều gì. */
const COMMON = new Set(
  'máy bộ cái chiếc kèm cho và có không nhà phòng màu trắng đen xanh mới cũ lít cm kg'.split(' '),
);
const wordsOf = (title: string) =>
  new Set(
    (
      title
        .normalize('NFC')
        .toLocaleLowerCase('vi')
        .match(/\p{L}+/gu) ?? []
    ).filter((word) => word.length > 1 && !COMMON.has(word)),
  );

/** 0 tới 1: trùng từ hai chữ có nghĩa trở lên là rất giống ("hút bụi"), trùng một chữ thì chưa nói lên gì nhiều. Trả kèm tên món đã xem giống nhất. */
export function closest(title: string, seen: string[]): { score: number; about: string | null } {
  const own = wordsOf(title);
  let best = { score: 0, about: null as string | null };
  // Chính món đã xem thì không cần giới thiệu là giống món khác.
  if (seen.includes(title)) return best;
  for (const other of seen) {
    const shared = [...wordsOf(other)].filter((word) => own.has(word)).length;
    const score = shared >= 2 ? 1 : shared / 4;
    if (score > best.score) best = { score, about: other };
  }
  return best;
}

type Scored = Candidate & { score: number; reason: ForYouReason; about: string | null };

function scoreOf(
  item: Candidate,
  viewer: Viewer,
  interest: Interest | undefined,
  views: number,
  now: Date,
): Scored {
  // Giá gấp bốn hoặc bằng một phần tư mức hay xem thì hết điểm giá.
  const priceGap = interest?.price
    ? Math.abs(Math.log(Math.max(1, item.price) / interest.price)) / Math.log(4)
    : 1;
  const like = closest(item.title, viewer.recentTitles);
  const parts: Record<Exclude<ForYouReason, 'SIMILAR'>, number> = {
    INTEREST: interest
      ? POINTS.interest * interest.share + POINTS.price * Math.max(0, 1 - priceGap)
      : 0,
    FOLLOWING: viewer.followingIds.has(item.ownerId) ? POINTS.following : 0,
    NEARBY: viewer.district !== null && viewer.district === item.district ? POINTS.nearby : 0,
    POPULAR: POINTS.popular * Math.min(1, Math.log1p(item.soldCount) / Math.log1p(POPULAR_AT)),
    NEW: POINTS.fresh * decay((now.getTime() - item.publishedAt) / DAY_MS),
  };
  // Lý do hiện ra là phần góp nhiều điểm nhất; rất giống một món vừa xem thì nói thẳng món đó cho dễ hiểu.
  const [top] = (Object.entries(parts) as [keyof typeof parts, number][]).reduce((best, part) =>
    part[1] > best[1] ? part : best,
  );
  const similar = like.score === 1;
  const reason = similar ? 'SIMILAR' : top;
  const total = Object.values(parts).reduce((sum, part) => sum + part, POINTS.similar * like.score);
  return {
    ...item,
    reason,
    about: similar ? like.about : null,
    score: total - (views >= MAX_REPEAT ? SEEN_PENALTY : 0),
  };
}

/** Xếp hạng rồi trộn. Cùng dữ liệu và cùng `now` thì luôn ra cùng thứ tự. */
export function rankForYou(candidates: Candidate[], viewer: Viewer, now: Date): Pick[] {
  const interests = interestsOf(viewer.signals, now);
  const views = new Map<string, number>();
  const gone = new Set<string>();
  for (const { type, ref, count } of viewer.signals) {
    if (ref.kind === 'POST') continue;
    const key = `${ref.kind}:${ref.id}`;
    if (type === 'VIEW') views.set(key, count);
    if (type === 'PURCHASE' || type === 'HIDE') gone.add(key);
  }
  const left = candidates
    .filter(({ ref }) => !gone.has(itemRefKey(ref)))
    .map((item) =>
      scoreOf(
        item,
        viewer,
        interests.get(item.category),
        views.get(itemRefKey(item.ref)) ?? 0,
        now,
      ),
    )
    .sort((a, b) => b.score - a.score || a.ref.id.localeCompare(b.ref.id));

  const picked: Scored[] = [];
  while (left.length) {
    const recent = picked.slice(1 - WINDOW).map(({ category }) => category);
    const fits = ({ category }: Scored) =>
      recent.filter((other) => other === category).length < MAX_IN_WINDOW;
    const explore = interests.size > 0 && (picked.length + 1) % EXPLORE_EVERY === 0;
    let index = explore
      ? left.findIndex((item) => !interests.has(item.category) && fits(item))
      : left.findIndex(fits);
    // Không còn món nào thỏa thì lấy món điểm cao nhất, thà lặp loại còn hơn thiếu hàng.
    if (index < 0) index = Math.max(0, left.findIndex(fits));
    picked.push(...left.splice(index, 1));
  }
  return picked.map(({ ref, reason, about }) => ({ ref, reason, about }));
}

/** Giỏ chỉ nói lên ý định mua trong ít ngày; để lâu hơn thì coi như đã nguội. */
const CART_DAYS = 3;
const CART_ITEMS = 10;

/** Món thêm giỏ trong 3 ngày mà chưa mua, chưa bấm "Không quan tâm", mới nhất trước. */
export function cartIntent(signals: Signal[], now: Date): ItemRef[] {
  const keyOf = ({ ref }: Signal) => `${ref.kind}:${ref.id}`;
  const done = new Set(
    signals.filter(({ type }) => type === 'PURCHASE' || type === 'HIDE').map(keyOf),
  );
  return signals
    .filter((signal) => signal.type === 'CART' && signal.ref.kind !== 'POST')
    .filter((signal) => now.getTime() - signal.lastAt.getTime() <= CART_DAYS * DAY_MS)
    .filter((signal) => !done.has(keyOf(signal)))
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime())
    .slice(0, CART_ITEMS)
    .map(({ ref }) => ref as ItemRef);
}

const RELATED_MAX = 10;

/**
 * "Xem món khác": cùng loại hàng, đang mua được, không phải của mình hay chính nó; tên giống nhất đứng trước, rồi tới
 * giá gần nhất, rồi bán chạy.
 */
export function rankRelated(base: MarketItemCard, cards: MarketItemCard[]): MarketItemCard[] {
  if (!base.category) return [];
  const likeness = ({ title }: MarketItemCard) =>
    title === base.title ? 1 : closest(title ?? '', base.title ? [base.title] : []).score;
  // Lệch giá tính theo tỷ lệ: rẻ bằng nửa và đắt gấp đôi là xa như nhau.
  const gap = ({ price }: MarketItemCard) =>
    Math.abs(Math.log(Math.max(1, price ?? 1) / Math.max(1, base.price ?? 1)));
  return cards
    .filter((card) => card.category === base.category && card.availability === 'AVAILABLE')
    .filter((card) => !card.isMine && itemRefKey(card.ref) !== itemRefKey(base.ref))
    .sort(
      (a, b) =>
        likeness(b) - likeness(a) ||
        gap(a) - gap(b) ||
        b.soldCount - a.soldCount ||
        a.ref.id.localeCompare(b.ref.id),
    )
    .slice(0, RELATED_MAX);
}
