/**
 * Bảng trạng thái của yêu cầu rút tiền: chỉ PENDING đi tiếp được, và chỉ admin đang nhận xử lý mới quyết định.
 * Trạng thái không có trong bảng là trạng thái cuối, nên không trả tiền hay trả lại ví lần hai.
 */
import type { WithdrawalStatus } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';

const transitions: Partial<Record<WithdrawalStatus, readonly WithdrawalStatus[]>> = {
  PENDING: ['PAID', 'REJECTED'],
};

export function assertWithdrawalTransition(from: WithdrawalStatus, to: WithdrawalStatus): void {
  if (!transitions[from]?.includes(to))
    throw AppException.conflict(
      'WITHDRAWAL_NOT_ALLOWED',
      'Yêu cầu rút tiền này đã được xử lý xong',
    );
}

export function assertClaimedBy(claimedBy: string | null, adminId: string): void {
  if (!claimedBy)
    throw AppException.conflict('WITHDRAWAL_NOT_ALLOWED', 'Hãy nhận xử lý trước khi quyết định');
  if (claimedBy !== adminId)
    throw AppException.conflict('CONFLICT', 'Quản trị viên khác đang xử lý yêu cầu này');
}
