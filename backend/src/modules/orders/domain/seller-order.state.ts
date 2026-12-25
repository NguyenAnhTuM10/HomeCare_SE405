// Domain: chỉ cho phép các bước trong bảng.
import type { SellerOrderStatus } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
const next: Record<SellerOrderStatus, SellerOrderStatus[]> = {
  PENDING_PAYMENT: ['AWAITING_PICKUP', 'CANCELLED'],
  AWAITING_PICKUP: ['SHIPPING', 'CANCELLED'],
  SHIPPING: ['DELIVERED'],
  DELIVERED: ['COMPLETED', 'RETURNED'],
  RETURNED: [],
  COMPLETED: [],
  CANCELLED: [],
};
// Từ chối bỏ bước.
export function assertSellerOrderTransition(from: SellerOrderStatus, to: SellerOrderStatus) {
  if (!next[from].includes(to))
    throw AppException.conflict('ORDER_INVALID_TRANSITION', 'Trạng thái không hợp lệ');
}
