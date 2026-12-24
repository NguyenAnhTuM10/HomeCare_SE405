/** Hạn báo lỗi: tiền chỉ tới người bán khi hết hạn mà không có yêu cầu trả hàng nào đang mở. */
import type { OrderChannel, ReturnStatus, SellerOrderStatus } from '@homecare/shared';

const DAY_MS = 86_400_000;
const REPORT_DAYS: Record<OrderChannel, number> = { SHOP: 7, RESALE: 3 };

type Facts = {
  status: SellerOrderStatus;
  heldForReturn: boolean;
  reportUntil: Date | null;
  returnRequest: { status: ReturnStatus } | null;
};

/** Giờ Việt Nam không đổi giờ mùa hè, mỗi ngày đủ 24 giờ. */
export const reportDeadline = (channel: OrderChannel, deliveredAt: Date) =>
  new Date(deliveredAt.getTime() + REPORT_DAYS[channel] * DAY_MS);

/** Tiền bị khóa khi có yêu cầu trả hàng chưa bị bác. */
export const isHeld = ({
  heldForReturn,
  returnRequest,
}: Pick<Facts, 'heldForReturn' | 'returnRequest'>) =>
  heldForReturn || (returnRequest !== null && returnRequest.status !== 'REJECTED');

export const isPayoutDue = (order: Facts, now: Date) =>
  order.status === 'DELIVERED' &&
  !isHeld(order) &&
  order.reportUntil !== null &&
  order.reportUntil <= now;
