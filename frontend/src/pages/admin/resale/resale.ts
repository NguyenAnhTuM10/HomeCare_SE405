/**
 * Luật thuần của trang quản trị đồ cũ (docs/specs/resale.md mục 5, 6.6, 7). Không import React để test bằng vitest.
 */
import {
  adminResaleReasonSchema,
  type AdminResaleListing,
  type AdminResaleReport,
  type InspectionAnswer,
  type InspectionGrade,
  type ResaleHiddenReason,
  type ResaleListingStatus,
  type ResaleReportReason,
  type ResaleReportStatus,
} from '@homecare/shared';
import { errorMessage } from '../support/support';

export const statusLabels: Record<ResaleListingStatus, string> = {
  DRAFT: 'Chưa kiểm định',
  INSPECTING: 'Đang kiểm định',
  READY: 'Đạt, chưa đăng',
  BLOCKED: 'Không đạt',
  PUBLISHED: 'Đang đăng',
  HIDDEN: 'Đã ẩn',
};
// Thứ tự trong ô lọc; `ALL` nghĩa là không gửi bộ lọc lên server.
export const listingFilters = {
  ALL: 'Tất cả',
  PUBLISHED: statusLabels.PUBLISHED,
  SUSPENDED: 'Đang bị treo',
  HIDDEN: statusLabels.HIDDEN,
  READY: statusLabels.READY,
  BLOCKED: statusLabels.BLOCKED,
  INSPECTING: statusLabels.INSPECTING,
  DRAFT: statusLabels.DRAFT,
};
export const reportFilters: Record<ResaleReportStatus, string> = {
  OPEN: 'Chờ xử lý',
  ACTIONED: 'Đã treo tin',
  DISMISSED: 'Đã bác',
};
export const gradeLabels: Record<InspectionGrade, string> = {
  GOOD: 'Đạt',
  FAIR: 'Đạt, có lỗi ngoại hình',
  FAILED: 'Không đạt',
  INCONCLUSIVE: 'Chưa kiểm được',
};
export const answerLabels: Record<InspectionAnswer, string> = {
  OK: 'Đạt',
  DEFECT: 'Có lỗi',
  NOT_TESTED: 'Chưa kiểm được',
};
export const reasonLabels: Record<ResaleReportReason, string> = {
  NOT_AS_REPORTED: 'Máy không đúng phiếu',
  FRAUD: 'Nghi lừa đảo',
  DUPLICATE: 'Tin trùng',
  ALREADY_SOLD: 'Máy đã bán',
  UNREACHABLE: 'Không liên lạc được',
};

const hiddenLabels: Record<ResaleHiddenReason, string> = {
  SOLD: 'đã bán',
  PAUSED: 'tạm ngưng',
  EXPIRED: 'hết hạn phiếu',
  BLOCKED: 'người bán bị khóa',
};

// Treo là cờ riêng nên đứng trước trạng thái; tin ẩn thì nói rõ vì sao: "Đã ẩn · đã bán", "Đã ẩn · hết hạn phiếu"…
export function listingLabel(
  listing: Pick<AdminResaleListing, 'status' | 'hiddenReason' | 'suspended'>,
): string {
  const label =
    listing.status === 'HIDDEN' && listing.hiddenReason
      ? `${statusLabels.HIDDEN} · ${hiddenLabels[listing.hiddenReason]}`
      : statusLabels[listing.status];
  return listing.suspended ? `Đang bị treo · ${label}` : label;
}

export type DecisionKind = 'suspend' | 'restore' | 'block' | 'unblock' | 'dismiss' | 'uphold';

// Khóa hoặc mở khóa người bán, có ở cả hai tab (mục 11).
export function sellerDecision(seller: AdminResaleListing['seller']): DecisionKind {
  return seller.blocked ? 'unblock' : 'block';
}

// Nút được phép bấm trên một tin: treo hoặc bỏ treo, khóa hoặc mở khóa người bán.
export function listingDecisions(
  listing: Pick<AdminResaleListing, 'suspended' | 'seller'>,
): DecisionKind[] {
  return [listing.suspended ? 'restore' : 'suspend', sellerDecision(listing.seller)];
}

// Báo cáo chỉ xử lý được khi còn OPEN: `uphold` (treo tin) hoặc `dismiss` (bác).
export function reportDecisions(report: Pick<AdminResaleReport, 'status'>): DecisionKind[] {
  return report.status === 'OPEN' ? ['uphold', 'dismiss'] : [];
}

/**
 * Chữ của từng hộp thoại. `consequence` nói đúng điều sẽ xảy ra (mục 5, 6.6). `canInvalidate` là có ô chọn
 * "Vô hiệu phiếu kiểm định", chỉ ở bỏ treo và treo theo báo cáo.
 */
export const decisions: Record<
  DecisionKind,
  { title: string; confirm: string; consequence: string; danger: boolean; canInvalidate: boolean }
> = {
  suspend: {
    title: 'Treo tin',
    confirm: 'Xác nhận treo tin',
    consequence:
      'Tin biến khỏi trang mua, đề nghị trả giá bị đóng, các cuộc chat về tin chỉ còn xem lại. Người bán nhận thông báo.',
    danger: true,
    canInvalidate: false,
  },
  restore: {
    title: 'Bỏ treo tin',
    confirm: 'Xác nhận bỏ treo',
    consequence:
      'Tin hiện lại nếu vẫn đang đăng và phiếu còn hiệu lực. Đề nghị trả giá đã đóng không mở lại.',
    danger: false,
    canInvalidate: true,
  },
  block: {
    title: 'Khóa mục đồ cũ',
    confirm: 'Xác nhận khóa',
    consequence:
      'Mọi tin đang đăng của người này bị ẩn. Họ không đăng tin, nhắn tin hay trả giá được nữa, nhưng vẫn đặt dịch vụ khác bình thường.',
    danger: true,
    canInvalidate: false,
  },
  unblock: {
    title: 'Mở khóa mục đồ cũ',
    confirm: 'Xác nhận mở khóa',
    consequence:
      'Người này dùng lại được mục đồ cũ. Các tin đã ẩn không tự hiện lại, họ phải tự đăng.',
    danger: false,
    canInvalidate: false,
  },
  dismiss: {
    title: 'Bác báo cáo',
    confirm: 'Xác nhận bác',
    consequence: 'Báo cáo được đóng, tin giữ nguyên như hiện tại.',
    danger: false,
    canInvalidate: false,
  },
  uphold: {
    title: 'Treo tin theo báo cáo',
    confirm: 'Xác nhận treo tin',
    consequence:
      'Tin biến khỏi trang mua, đề nghị trả giá bị đóng, các cuộc chat về tin chỉ còn xem lại. Mọi báo cáo đang chờ của tin này cũng được đóng. Người bán nhận thông báo nhưng không biết ai đã báo.',
    danger: true,
    canInvalidate: true,
  },
};

export type DecisionTarget = { listingId: string; sellerId: string; reportId?: string };

// Đường dẫn và nội dung gửi lên cho từng quyết định, theo bảng API mục 7. `reason` đã cắt khoảng trắng.
export function decisionRequest(
  kind: DecisionKind,
  target: DecisionTarget,
  reason: string,
  invalidateReport: boolean,
): { path: string; body: Record<string, unknown> } {
  const text = reason.trim();
  const listing = `/admin/resale/listings/${target.listingId}`;
  switch (kind) {
    case 'suspend':
      return { path: `${listing}/suspend`, body: { reason: text } };
    case 'restore':
      return { path: `${listing}/restore`, body: { reason: text, invalidateReport } };
    case 'block':
    case 'unblock':
      return { path: `/admin/resale/users/${target.sellerId}/${kind}`, body: { reason: text } };
    // Server từ chối bác báo cáo kèm vô hiệu phiếu nên `dismiss` luôn gửi false.
    case 'dismiss':
    case 'uphold':
      return {
        path: `/admin/resale/reports/${target.reportId}/resolve`,
        body: {
          outcome: kind === 'uphold' ? 'SUSPEND' : 'DISMISS',
          invalidateReport: kind === 'uphold' && invalidateReport,
          reason: text,
        },
      };
  }
}

export const reasonValid = (reason: string) =>
  adminResaleReasonSchema.safeParse({ reason }).success;

// "25%" làm tròn số nguyên; mẫu số 0 thì "Chưa có".
export function rate(part: number, total: number): string {
  return total ? `${Math.round((part / total) * 100)}%` : 'Chưa có';
}

// Câu lỗi theo mã; mã không có riêng ở đây thì dùng `errorMessage` của trang Hỗ trợ.
export function resaleErrorMessage(code?: string): string {
  // Server trả mã này khi người khác vừa quyết định trước (mục 5, 6.6).
  return code === 'RESALE_INVALID_TRANSITION'
    ? 'Trạng thái đã thay đổi. Vui lòng kiểm tra lại.'
    : errorMessage(code);
}
