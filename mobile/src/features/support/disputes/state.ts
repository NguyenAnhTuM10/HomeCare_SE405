/**
 * Tầng nghiệp vụ HC-99 cho POST /disputes.
 * Giới hạn dữ liệu khách nhập và diễn giải lỗi từ máy chủ.
 */
import {
  DISPUTE_DESCRIPTION_MAX,
  DISPUTE_DESCRIPTION_MIN,
  DISPUTE_PHOTOS_MAX,
  DISPUTE_PHOTOS_MIN,
  type CreateDisputeInput,
  type DisputeKind,
} from '@homecare/shared';
export type Kind = CreateDisputeInput['kind'];
export const labels: Record<DisputeKind, string> = {
  SERVICE_QUALITY: 'Chất lượng dịch vụ',
  DAMAGE: 'Hư hỏng tài sản',
  WARRANTY_REDO: 'Bảo hành / làm lại',
  OTHER: 'Khác',
  CASH_MISMATCH: 'Chênh lệch tiền mặt',
};
// Spec đồ cũ mục 6.1: lịch kiểm định chỉ nhận khiếu nại thường trong 24 giờ.
export function kinds(warranty: boolean, domain?: string): Kind[] {
  if (domain === 'INSPECTION') return warranty ? [] : ['SERVICE_QUALITY', 'DAMAGE', 'OTHER'];
  return warranty ? ['WARRANTY_REDO'] : ['SERVICE_QUALITY', 'DAMAGE', 'WARRANTY_REDO', 'OTHER'];
}
export function validForm(
  kind: DisputeKind,
  description: string,
  count: number,
  warranty: boolean,
  domain?: string,
) {
  const length = description.trim().length;
  return (
    kinds(warranty, domain).some((value) => value === kind) &&
    length >= DISPUTE_DESCRIPTION_MIN &&
    length <= DISPUTE_DESCRIPTION_MAX &&
    count >= DISPUTE_PHOTOS_MIN &&
    count <= DISPUTE_PHOTOS_MAX
  );
}

export function disputeError(code?: string) {
  switch (code) {
    case 'DISPUTE_WINDOW_CLOSED':
      return 'Đã hết hạn khiếu nại cho loại đã chọn.';
    case 'DISPUTE_NOT_ALLOWED':
      return 'Lịch này chưa đủ điều kiện khiếu nại.';
    case 'DISPUTE_ALREADY_OPEN':
      return 'Lịch này đã có khiếu nại đang xử lý.';
    case 'DISPUTE_PHOTO_MISSING':
      return 'Thiếu ảnh minh chứng. Vui lòng gửi lại để tải lại ảnh.';
    case 'VALIDATION_FAILED':
      return 'Thông tin không hợp lệ. Hãy kiểm tra loại, mô tả và ảnh.';
    default:
      return 'Không thể gửi khiếu nại. Kiểm tra kết nối và thử lại.';
  }
}

export interface Attempt {
  key: string;
  fingerprint: string;
  photoKeys: string[];
}
// Mất phản hồi POST có thể xảy ra sau khi máy chủ đã tạo đơn. Giữ cả key và khóa
// ảnh để lần thử lại có cùng nội dung, chỉ sinh key mới khi khách đổi yêu cầu.
export function nextAttempt(
  previous: Attempt | null,
  input: Omit<CreateDisputeInput, 'photoKeys'>,
  uris: string[],
  uuid: () => string,
): Attempt {
  const fingerprint = JSON.stringify([input, uris]);
  return previous?.fingerprint === fingerprint
    ? previous
    : { key: uuid(), fingerprint, photoKeys: [] };
}
