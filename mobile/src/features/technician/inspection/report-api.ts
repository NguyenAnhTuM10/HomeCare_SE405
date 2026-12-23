// Lớp API phiếu kiểm định cho màn phiếu và màn Báo cáo của KTV.
// Dùng hợp đồng resale §6.2 để đọc mẫu, tải ảnh nhãn và nộp phiếu.
import { ApiError, api } from '@/lib/api-client';
import {
  resalePhotoUploadSchema,
  submitInspectionReportResponseSchema,
  technicianInspectionSchema,
  type InspectionGrade,
  type SubmitInspectionReportInput,
} from '@homecare/shared';
import { runJobAction, type JobActionAttempt } from '../jobs/job-action';
import { photoForm } from '../reports/report';

export type InspectionSubmission = { grade: InspectionGrade; total?: number };

function inspectionPath(bookingId: string) {
  return '/resale/inspections/' + encodeURIComponent(bookingId);
}

export async function readInspection(bookingId: string, ownerId: string) {
  return technicianInspectionSchema.parse(await api(inspectionPath(bookingId), { ownerId }));
}

export async function uploadInspectionLabel(bookingId: string, ownerId: string, uri: string) {
  // §6.2: ảnh nhãn gắn với phiếu, nên dùng khóa server trả về từ đường dẫn kiểm định riêng.
  const body = await photoForm(uri, 'label.jpg');
  const upload = resalePhotoUploadSchema.parse(
    await api(inspectionPath(bookingId) + '/photos', { method: 'POST', body, ownerId }),
  );
  return upload.photoKey;
}

export async function submitInspectionReport(
  bookingId: string,
  ownerId: string,
  attempt: JobActionAttempt,
  prepare: () => Promise<SubmitInspectionReportInput>,
): Promise<InspectionSubmission | undefined> {
  let result: InspectionSubmission | undefined;
  let alreadySubmitted: ApiError | undefined;
  await runJobAction(
    attempt,
    async (idempotencyKey) => {
      try {
        const body = await prepare();
        const submitted = submitInspectionReportResponseSchema.parse(
          await api(inspectionPath(bookingId) + '/report', {
            method: 'POST',
            ownerId,
            idempotencyKey,
            body,
          }),
        );
        result = { grade: submitted.grade, total: submitted.total };
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'RESALE_REPORT_EXISTS') throw error;
        alreadySubmitted = error;
      }
    },
    async () => {
      // §6.2: phiếu đã nộp là cố định. Đọc lại kết luận, vì GET không có tổng tiền.
      if (!alreadySubmitted) return;
      const { report } = await readInspection(bookingId, ownerId);
      if (!report) throw new Error('Chưa tải được phiếu đã nộp.');
      result = { grade: report.grade };
    },
  );
  return result;
}
