/** Luật tỷ lệ hoa hồng dùng chung cho cộng đồng, giới thiệu và đơn hàng (docs/specs/market.md mục 5). */
import { SHOP_COMMISSION_GRACE_DAYS } from '@homecare/shared';

/** Đồ cũ có hoa hồng cố định, trích từ phí sàn chứ không trừ tiền người bán. Đồ mới thì shop tự đặt từng sản phẩm. */
export const USED_COMMISSION_PERCENT = 1;

const DAY_MS = 86_400_000;

/** Một lần shop hạ tỷ lệ: mức trước khi hạ và lúc hạ. */
export type CommissionCut = { oldPercent: number; cutAt: Date };

export const cutKeptUntil = ({ cutAt }: CommissionCut) =>
  new Date(cutAt.getTime() + SHOP_COMMISSION_GRACE_DAYS * DAY_MS);

/** Lần hạ sớm nhất còn ảnh hưởng tới hôm nay. */
export const oldestLiveCut = (now: Date) =>
  new Date(now.getTime() - SHOP_COMMISSION_GRACE_DAYS * DAY_MS);

/**
 * Lần hạ mà nội dung có từ `promotedSince` còn được giữ mức cũ, cao hơn mức hiện tại; `null` khi theo mức hiện tại.
 * Nhiều lần cùng giữ thì lấy mức cao nhất, bằng nhau thì lấy lần hết hạn muộn nhất.
 */
export function keptCut(
  current: number,
  cuts: CommissionCut[],
  promotedSince: Date,
  now: Date,
): CommissionCut | null {
  const live = cuts.filter(
    (cut) => cut.oldPercent > current && promotedSince < cut.cutAt && now < cutKeptUntil(cut),
  );
  const [best] = live.sort((a, b) => b.oldPercent - a.oldPercent || +b.cutAt - +a.cutAt);
  return best ?? null;
}

/**
 * Tỷ lệ cho nội dung giới thiệu có từ `promotedSince`. Nội dung có trước lúc hạ còn giữ mức cũ 30 ngày, nên người làm
 * nội dung không bị hạ tiền sau khi đã đăng. Tăng thì có hiệu lực ngay cho tất cả.
 */
export const promotedPercent = (
  current: number,
  cuts: CommissionCut[],
  promotedSince: Date,
  now: Date,
): number => keptCut(current, cuts, promotedSince, now)?.oldPercent ?? current;
