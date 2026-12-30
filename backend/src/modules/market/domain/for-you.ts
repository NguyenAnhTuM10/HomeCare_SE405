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
} from '@homecare/shared';

const DAY_MS = 86_400_000;

export type SignalType = 'VIEW' | 'LIKE' | 'CART' | 'PURCHASE';
export type Signal = {
  type: SignalType;
  ref: ItemRef;
  category: HomeCategory;
  price: number;
  count: number;
  lastAt: Date;
};
export type Viewer = { signals: Signal[]; followingIds: Set<string>; district: string | null };
export type Candidate = {
  ref: ItemRef;
  ownerId: string;
  category: HomeCategory;
  price: number;
  district: string | null;
  soldCount: number;
  publishedAt: number;
};
export type Pick = { ref: ItemRef; reason: ForYouReason };

/** Càng gần quyết định mua thì càng nặng. */
const SIGNAL_WEIGHT: Record<SignalType, number> = { VIEW: 1, LIKE: 2, CART: 4, PURCHASE: 5 };
/** Xem đi xem lại một món không được lấn át mọi thứ khác. */
const MAX_REPEAT = 3;
const HALF_LIFE_DAYS = 14;
export const SIGNAL_DAYS = 90;

const POINTS = { interest: 40, price: 15, following: 15, nearby: 10, popular: 10, fresh: 10 };
/** Đã xem nhiều lần mà không mua thì nhường chỗ cho món khác. */
const SEEN_PENALTY = 10;
/** Trong 4 món liền nhau tối đa 2 món cùng loại; cứ 5 món có 1 món ngoài sở thích, để không bị nhốt trong một loại. */
const WINDOW = 4;
const MAX_IN_WINDOW = 2;
const EXPLORE_EVERY = 5;

export type Interest = { share: number; price: number };

const decay = (days: number) => 0.5 ** (Math.max(0, days) / HALF_LIFE_DAYS);

/** Mức quan tâm từng loại hàng, loại cao nhất là 1, kèm giá trung bình (theo thang log) hay xem. */
export function interestsOf(signals: Signal[], now: Date): Map<HomeCategory, Interest> {
  const sums = new Map<HomeCategory, { weight: number; logPrice: number }>();
  for (const { type, category, price, count, lastAt } of signals) {
    const age = (now.getTime() - lastAt.getTime()) / DAY_MS;
    const weight = SIGNAL_WEIGHT[type] * Math.min(count, MAX_REPEAT) * decay(age);
    const sum = sums.get(category) ?? { weight: 0, logPrice: 0 };
    sum.weight += weight;
    sum.logPrice += weight * Math.log(Math.max(1, price));
    sums.set(category, sum);
  }
  // Vừa mua máy giặt, tủ lạnh, máy lạnh thì không cần cái thứ hai: thôi gợi ý loại đó.
  for (const { type, category } of signals)
    if (type === 'PURCHASE' && isInspectedCategory(category)) sums.delete(category);
  const top = Math.max(0, ...[...sums.values()].map(({ weight }) => weight));
  return new Map(
    [...sums]
      .filter(([, { weight }]) => weight > 0)
      .map(([category, { weight, logPrice }]) => [
        category,
        { share: weight / top, price: Math.exp(logPrice / weight) },
      ]),
  );
}

export const topCategories = (interests: Map<HomeCategory, Interest>, count: number) =>
  [...interests]
    .sort(([, a], [, b]) => b.share - a.share)
    .slice(0, count)
    .map(([category]) => category);

type Scored = Candidate & { score: number; reason: ForYouReason };

function scoreOf(
  item: Candidate,
  viewer: Viewer,
  interest: Interest | undefined,
  views: number,
  now: Date,
): Scored {
  // Giá gấp bốn hoặc bằng một phần tư mức hay xem thì hết điểm giá.
  const priceGap = interest
    ? Math.abs(Math.log(Math.max(1, item.price) / interest.price)) / Math.log(4)
    : 1;
  const parts: Record<ForYouReason, number> = {
    INTEREST: interest
      ? POINTS.interest * interest.share + POINTS.price * Math.max(0, 1 - priceGap)
      : 0,
    FOLLOWING: viewer.followingIds.has(item.ownerId) ? POINTS.following : 0,
    NEARBY: viewer.district !== null && viewer.district === item.district ? POINTS.nearby : 0,
    POPULAR: POINTS.popular * Math.min(1, Math.log1p(item.soldCount) / Math.log1p(50)),
    NEW: POINTS.fresh * decay((now.getTime() - item.publishedAt) / DAY_MS),
  };
  // Lý do hiện ra là phần góp nhiều điểm nhất, đúng thứ đã đẩy món này lên.
  const [reason] = (Object.entries(parts) as [ForYouReason, number][]).reduce((best, part) =>
    part[1] > best[1] ? part : best,
  );
  const total = Object.values(parts).reduce((sum, part) => sum + part, 0);
  return { ...item, reason, score: total - (views >= MAX_REPEAT ? SEEN_PENALTY : 0) };
}

/** Xếp hạng rồi trộn. Cùng dữ liệu và cùng `now` thì luôn ra cùng thứ tự. */
export function rankForYou(candidates: Candidate[], viewer: Viewer, now: Date): Pick[] {
  const interests = interestsOf(viewer.signals, now);
  const views = new Map<string, number>();
  const bought = new Set<string>();
  for (const { type, ref, count } of viewer.signals) {
    if (type === 'VIEW') views.set(itemRefKey(ref), count);
    if (type === 'PURCHASE') bought.add(itemRefKey(ref));
  }
  const left = candidates
    .filter(({ ref }) => !bought.has(itemRefKey(ref)))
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
  return picked.map(({ ref, reason }) => ({ ref, reason }));
}
