// Domain: chỉ cho phép các bước trong bảng.
import type { ReturnStatus } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
const next: Record<ReturnStatus, ReturnStatus[]> = {
  OPEN: ['REVIEWING', 'RETURNING', 'REJECTED'],
  REVIEWING: ['RETURNING', 'REJECTED', 'REFUNDING'],
  RETURNING: ['REFUNDING', 'REVIEWING'],
  REFUNDING: ['REFUNDED'],
  REFUNDED: [],
  REJECTED: [],
};
// Từ chối bỏ bước.
export function assertReturnTransition(from: ReturnStatus, to: ReturnStatus) {
  if (!next[from].includes(to))
    throw AppException.conflict('RETURN_INVALID_TRANSITION', 'Trạng thái không hợp lệ');
}
