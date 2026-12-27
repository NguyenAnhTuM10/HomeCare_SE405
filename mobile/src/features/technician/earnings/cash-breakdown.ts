/** Tách một đơn tiền mặt cho thợ dễ đối chiếu: cầm bao nhiêu, giữ bao nhiêu, nộp lại bao nhiêu và vì sao. */
import type { MyEarnings } from '@homecare/shared';

type Job = MyEarnings['income']['jobs'][number];

export type CashBreakdown = {
  /** Tiền mặt khách đưa thợ. */
  collected: number;
  /** Phần nộp lại HomeCare; số âm là HomeCare bù cho thợ (mã giảm giá lớn hơn hoa hồng và phí). */
  payBack: number;
  /** Phí dịch vụ trừ mã giảm giá; số âm là phần mã giảm giá HomeCare chịu. */
  feeAfterVoucher: number;
};

/** Server chỉ gửi số đã chốt; ở đây chỉ trừ ra các phần để hiện, không tính lại tiền. */
export function cashBreakdown({ collected, net, price }: Job): CashBreakdown | null {
  if (collected === null) return null;
  return { collected, payBack: collected - net, feeAfterVoucher: collected - price };
}
