import type { Voucher } from '../../generated/prisma/client';

type VoucherLimits = Pick<Voucher, 'startsAt' | 'endsAt' | 'usageLimit' | 'usedCount'>;

/** A voucher can be offered while inside its window (`startsAt <= now < endsAt`) and not used up. */
export function isVoucherRedeemable(voucher: VoucherLimits, now: Date): boolean {
  const inWindow = voucher.startsAt <= now && now < voucher.endsAt;
  const hasUsesLeft = voucher.usageLimit === null || voucher.usedCount < voucher.usageLimit;
  return inWindow && hasUsesLeft;
}
