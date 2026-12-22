/**
 * Tầng API của bước sửa và kiểm lại (spec resale mục 6.2, 7).
 */
import type { Onsite, RecheckInspectionInput } from '@homecare/shared';
import type { JobActionAttempt } from '../jobs/job-action';
import type { InspectionSubmission } from './report-api';

// `GET /technician/jobs/:bookingId/onsite`; `waiting` là id báo giá đang chờ để server giữ yêu cầu tới khi có kết quả.
export async function readOnsite(
  bookingId: string,
  ownerId: string,
  waiting?: string,
): Promise<Onsite> {
  throw new Error('Chưa viết');
}

/**
 * `POST /resale/inspections/:bookingId/recheck`, khóa và thử lại qua `runJobAction` như `submitInspectionReport`.
 * RESALE_REPORT_EXISTS nghĩa là lần trước đã tới server: đọc lại phiếu và trả kết luận của `recheck`, không báo lỗi.
 */
export async function submitRecheck(
  bookingId: string,
  ownerId: string,
  attempt: JobActionAttempt,
  prepare: () => Promise<RecheckInspectionInput>,
): Promise<InspectionSubmission | undefined> {
  throw new Error('Chưa viết');
}
