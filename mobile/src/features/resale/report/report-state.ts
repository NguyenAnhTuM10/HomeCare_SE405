/**
 * Luật thuần của biểu mẫu báo cáo tin (spec mục 6.6). Không import React hay API.
 */
import {
  RESALE_REPORT_DESCRIPTION_MAX,
  RESALE_REPORT_DESCRIPTION_MIN,
  type CreateResaleReportInput,
  type ResaleReportReason,
} from '@homecare/shared';

export const reportReasons: Record<ResaleReportReason, string> = {
  NOT_AS_REPORTED: 'Máy không đúng phiếu',
  FRAUD: 'Nghi lừa đảo',
  DUPLICATE: 'Tin trùng',
  ALREADY_SOLD: 'Máy đã bán',
  UNREACHABLE: 'Không liên lạc được',
};

export type ReportDraft = {
  reason?: ResaleReportReason;
  description: string;
  photoCount: number;
};

// Câu nói rõ còn thiếu gì, theo thứ tự lý do → mô tả → ảnh; null là gửi được. Cùng luật với `createResaleReportSchema`.
export function reportProblem(draft: ReportDraft): string | null {
  if (!draft.reason) return 'Chọn lý do báo cáo';
  // Server đếm sau khi cắt khoảng trắng, app đếm giống vậy.
  const length = draft.description.trim().length;
  if (length < RESALE_REPORT_DESCRIPTION_MIN) {
    return 'Mô tả cần ít nhất ' + RESALE_REPORT_DESCRIPTION_MIN + ' ký tự';
  }
  if (length > RESALE_REPORT_DESCRIPTION_MAX) {
    return 'Mô tả tối đa ' + RESALE_REPORT_DESCRIPTION_MAX + ' ký tự';
  }
  // Mục 6.6: nói máy không đúng phiếu thì phải có ảnh để admin đối chiếu.
  if (draft.reason === 'NOT_AS_REPORTED' && draft.photoCount === 0) {
    return 'Thêm ít nhất một ảnh khi báo máy không đúng phiếu';
  }
  return null;
}

// Nội dung gửi lên, mô tả đã cắt khoảng trắng.
export function reportInput(
  draft: ReportDraft & { reason: ResaleReportReason },
  photoKeys: string[],
): CreateResaleReportInput {
  return { reason: draft.reason, description: draft.description.trim(), photoKeys };
}

// `alreadyReported` để màn hình thay biểu mẫu bằng câu "Bạn đã báo cáo tin này." thay vì mời gửi lại.
export function reportError(cause: unknown): { message: string; alreadyReported: boolean } {
  // Nhận ApiError qua tên thay vì instanceof để không kéo api-client (mô-đun native) vào luật thuần.
  const error = cause instanceof Error && cause.name === 'ApiError' ? cause : null;
  const code = error && 'code' in error ? error.code : null;
  // Mục 6.6: mỗi người báo một lần cho mỗi tin, server trả CONFLICT cho lần sau.
  if (code === 'CONFLICT') return { message: 'Bạn đã báo cáo tin này.', alreadyReported: true };
  const messages: Record<string, string> = {
    RESALE_OWN_LISTING: 'Không thể báo cáo tin của chính bạn.',
    RESALE_BLOCKED_USER: 'Tài khoản của bạn đang bị khóa mục đồ cũ.',
    NOT_FOUND: 'Tin này không còn nữa.',
  };
  const known = typeof code === 'string' ? messages[code] : undefined;
  return {
    message: known ?? error?.message ?? 'Có lỗi xảy ra. Vui lòng thử lại.',
    alreadyReported: false,
  };
}
