/**
 * Layer domain (HC-63): bảng trạng thái (State table) của khiếu nại, thuần logic, không đụng DB.
 * Luật: docs/specs/luong-nghiep-vu.md mục 5.8. Chỉ admin được chuyển trạng thái; khách chỉ mở khiếu nại.
 * DisputeAdminService gọi assertDisputeTransition() trước khi ghi. Cùng kiểu với booking.state.ts.
 */
import { ErrorCode, type DisputeStatus } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';

export interface DisputeTransitionRule {
  from: DisputeStatus;
  to: DisputeStatus;
}

// STATE TABLE pattern: luật là dữ liệu, không phải chuỗi if/else. Cặp (from, to) không có dòng thì bị từ chối
// (deny by default). RESOLVED và REJECTED là trạng thái cuối, không có dòng đi ra.
// Điều kiện đi kèm (outcome khi RESOLVED, lý do khi REJECTED) do zod schema trong packages/shared ép ở biên API.
export const disputeTransitionRules: readonly DisputeTransitionRule[] = [
  { from: 'OPEN', to: 'REVIEWING' }, // admin nhận xử lý
  { from: 'REVIEWING', to: 'RESOLVED' }, // admin giải quyết (cần outcome)
  { from: 'REVIEWING', to: 'REJECTED' }, // admin từ chối sau khi xem xét (cần lý do)
  { from: 'OPEN', to: 'REJECTED' }, // admin từ chối ngay, không cần xem xét (cần lý do)
];

export function canTransitionDispute(from: DisputeStatus, to: DisputeStatus): boolean {
  return disputeTransitionRules.some((rule) => rule.from === from && rule.to === to);
}

// Bước không có trong bảng trả 409: trạng thái của khiếu nại đã đổi (ví dụ hai admin cùng bấm) chứ không phải lỗi dữ liệu.
export function assertDisputeTransition(from: DisputeStatus, to: DisputeStatus): void {
  if (!canTransitionDispute(from, to)) {
    throw AppException.conflict(
      ErrorCode.DISPUTE_INVALID_TRANSITION,
      'Khiếu nại không thể chuyển sang trạng thái này',
    );
  }
}
