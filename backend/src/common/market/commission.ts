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
 * Tỷ lệ cho nội dung giới thiệu có từ `promotedSince`. Nội dung có trước lúc hạ còn giữ mức cũ 30 ngày, nên người làm
 * nội dung không bị hạ tiền sau khi đã đăng. Tăng thì có hiệu lực ngay vì luôn lấy mức cao nhất.
 */
export function promotedPercent(
  current: number,
  cuts: CommissionCut[],
  promotedSince: Date,
  now: Date,
): number {
  const kept = cuts.filter((cut) => promotedSince < cut.cutAt && now < cutKeptUntil(cut));
  return Math.max(current, ...kept.map(({ oldPercent }) => oldPercent));
}

/** Lần hạ còn giữ mức cao nhất, để báo cho người giới thiệu; `null` khi không ai còn hưởng mức cũ. */
export function bestLiveCut(current: number, cuts: CommissionCut[], now: Date) {
  return cuts
    .filter((cut) => cut.oldPercent > current && now < cutKeptUntil(cut))
    .reduce<CommissionCut | null>(
      (best, cut) => (best && best.oldPercent >= cut.oldPercent ? best : cut),
      null,
    );
}
