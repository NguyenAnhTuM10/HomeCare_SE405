/**
 * Layer domain (HC-63): chính sách cửa sổ khiếu nại, hàm thuần không đụng DB.
 * Luật: docs/specs/luong-nghiep-vu.md mục 5.8. DisputeService gọi assertCanOpenDispute() trước khi tạo khiếu nại,
 * truyền vào dữ kiện do booking cung cấp (BookingQueryService.getDisputeContext), không nhận gì từ client ngoài `kind`.
 */
import {
  ErrorCode,
  type BookingStatus,
  type DisputeKind,
  type ServiceDomain,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';

const HOUR_MS = 60 * 60 * 1000;
export const DISPUTE_WINDOW_MS = 24 * HOUR_MS;
export const REPAIR_WARRANTY_WINDOW_MS = 7 * 24 * HOUR_MS;

export interface DisputeWindowInput {
  status: BookingStatus;
  serviceDomain: ServiceDomain;
  completedAt: Date | null;
  kind: DisputeKind;
  now: Date;
}

// Quy tắc 5.8: trong 24 giờ sau COMPLETED mọi loại hợp lệ; từ 24 giờ đến 7 ngày chỉ lịch sửa chữa
// và chỉ loại WARRANTY_REDO (bảo hành "làm lại" miễn phí). Quá 7 ngày hoặc không khớp thì đóng.
export function assertCanOpenDispute({
  status,
  serviceDomain,
  completedAt,
  kind,
  now,
}: DisputeWindowInput): void {
  // Chỉ job hoàn tất trong app mới được khiếu nại (5.8): chưa COMPLETED là không đủ điều kiện, không phải hết hạn.
  if (status !== 'COMPLETED') {
    throw AppException.conflict(
      ErrorCode.DISPUTE_NOT_ALLOWED,
      'Chỉ lịch đã hoàn tất mới có thể khiếu nại',
    );
  }
  // Thiếu dòng lịch sử COMPLETED (dữ liệu nhập tay) thì không xác định được mốc: đóng theo hướng an toàn (fail-closed).
  const elapsed = completedAt ? now.getTime() - completedAt.getTime() : Infinity;
  if (elapsed <= DISPUTE_WINDOW_MS) return;
  if (
    elapsed <= REPAIR_WARRANTY_WINDOW_MS &&
    serviceDomain === 'REPAIR' &&
    kind === 'WARRANTY_REDO'
  ) {
    return;
  }
  throw AppException.conflict(
    ErrorCode.DISPUTE_WINDOW_CLOSED,
    'Đã quá thời hạn khiếu nại của lịch đặt này',
  );
}
