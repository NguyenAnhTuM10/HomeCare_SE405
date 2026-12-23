/**
 * Tầng API của bước sửa và kiểm lại (spec resale mục 6.2, 7).
 */
import { ApiError, api } from '@/lib/api-client';
import {
  onsiteSchema,
  submitInspectionReportResponseSchema,
  type Onsite,
  type RecheckInspectionInput,
} from '@homecare/shared';
import { runJobAction, type JobActionAttempt } from '../jobs/job-action';
import { readInspection, type InspectionSubmission } from './report-api';

// `GET /technician/jobs/:bookingId/onsite`; `waiting` là id báo giá đang chờ để server giữ yêu cầu tới khi có kết quả.
export async function readOnsite(
  bookingId: string,
  ownerId: string,
  waiting?: string,
): Promise<Onsite> {
  const path = '/technician/jobs/' + encodeURIComponent(bookingId) + '/onsite';
  const query = waiting ? '?waiting=' + encodeURIComponent(waiting) : '';
  return onsiteSchema.parse(await api(path + query, { ownerId }));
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
  let result: InspectionSubmission | undefined;
  let alreadySubmitted = false;
  await runJobAction(
    attempt,
    async (idempotencyKey) => {
      try {
        const submitted = submitInspectionReportResponseSchema.parse(
          await api('/resale/inspections/' + encodeURIComponent(bookingId) + '/recheck', {
            method: 'POST',
            ownerId,
            idempotencyKey,
            body: await prepare(),
          }),
        );
        result = { grade: submitted.grade, total: submitted.total };
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'RESALE_REPORT_EXISTS') throw error;
        alreadySubmitted = true;
      }
    },
    async () => {
      if (!alreadySubmitted) return;
      // §6.2: chỉ nhận kết luận lần hai khi server đã ghi nhận phiếu kiểm lại.
      const { recheck } = await readInspection(bookingId, ownerId);
      if (!recheck) throw new Error('Chưa tải được phiếu kiểm lại đã nộp.');
      result = { grade: recheck.grade };
    },
  );
  return result;
}
