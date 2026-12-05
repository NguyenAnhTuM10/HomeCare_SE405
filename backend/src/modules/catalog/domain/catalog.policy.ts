/**
 * Layer domain của catalog (HC-17, PR #37): luật nghiệp vụ thuần "voucher có được hiển thị/dùng không".
 * Vì sao nằm ở domain: đây là luật nghiệp vụ (Policy pattern), không phải truy vấn. Hàm thuần (không DB, không
 * Prisma, không đọc đồng hồ), nên unit-test được và HC-29/booking có thể dùng lại cùng một luật.
 * Được gọi bởi CatalogService; không gọi ai.
 */

/** The only voucher fields the rule needs; structural so the domain stays free of Prisma. */
interface VoucherLimits {
  startsAt: Date;
  endsAt: Date;
  usageLimit: number | null;
  usedCount: number;
}

/**
 * Voucher hợp lệ khi `startsAt <= now < endsAt` (đầu cửa sổ gồm, cuối cửa sổ không gồm) và còn lượt dùng.
 * Truyền `now` vào thay vì gọi `new Date()` để test cố định được thời điểm.
 */
/** A voucher can be offered while inside its window (`startsAt <= now < endsAt`) and not used up. */
export function isVoucherRedeemable(voucher: VoucherLimits, now: Date): boolean {
  // Cửa sổ thời gian: đúng ngày bắt đầu là dùng được, đúng giây hết hạn là đã hết.
  const inWindow = voucher.startsAt <= now && now < voucher.endsAt;
  // Giới hạn lượt: `usageLimit` null = không giới hạn; ngược lại phải còn `usedCount < usageLimit`.
  const hasUsesLeft = voucher.usageLimit === null || voucher.usedCount < voucher.usageLimit;
  return inWindow && hasUsesLeft;
}
