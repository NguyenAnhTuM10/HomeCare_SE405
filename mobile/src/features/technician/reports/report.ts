// Lớp biểu mẫu báo cáo hoàn thành dùng chung bởi màn Báo cáo KTV.
// Báo cáo giữ quy tắc ảnh hiện trường và chờ phiếu kiểm định theo spec resale §6.2.
import {
  technicianJobReportRequestSchema,
  type TechnicianJob,
  technicianReportPhotoResponseSchema,
  technicianJobReportResponseSchema,
} from '@homecare/shared';
import { Platform } from 'react-native';
import { api } from '@/lib/api-client';
import { completionBlocker } from '../inspection/repair-step';

export type Phase = 'before' | 'after';
export type Photos = Record<Phase, string>;
export type InspectionCompletionState =
  'checking' | 'retrying' | 'missing' | 'waiting' | 'recheck' | 'submitted' | 'error';

const inspectionMessages = {
  checking: 'Đang kiểm tra phiếu kiểm định…',
  retrying: 'Đang kiểm tra lại phiếu kiểm định…',
  missing: completionBlocker('report'),
  waiting: completionBlocker('waiting'),
  recheck: completionBlocker('recheck'),
  submitted: null,
  error: 'Chưa kiểm tra được phiếu kiểm định. Vui lòng thử lại.',
};

// Spec resale §6.2: chờ server xác nhận phiếu và bước sửa trước khi mở nút gửi.
export function inspectionCompletionBlocker(
  requiresInspection: boolean,
  state: InspectionCompletionState,
): string | null {
  return requiresInspection ? inspectionMessages[state] : null;
}

// HC-54: tham số điều hướng chỉ được chọn trong các job đang thực hiện của KTV.
export function findReportJob<T extends Pick<TechnicianJob, 'id' | 'status'>>(
  jobs: T[],
  bookingId: string,
) {
  return jobs.find((job) => job.id === bookingId && job.status === 'IN_PROGRESS');
}

/** Những phần báo cáo còn thiếu, để màn hình nói rõ vì sao chưa gửi được thay vì chỉ khóa nút. */
export function missingReportParts(photos: Photos, checked: number, total: number) {
  return [
    !photos.before && 'ảnh trước khi làm',
    !photos.after && 'ảnh sau khi làm',
    checked < total && `${total - checked} mục kiểm tra`,
  ].filter((part): part is string => !!part);
}

/** Đóng gói ảnh vừa chụp vào trường `photo`. Dùng chung cho ảnh báo cáo (HC-54), ảnh báo giá (HC-104) và ảnh khiếu nại (HC-115). */
export async function photoForm(uri: string, name: string) {
  const body = new FormData();
  // Trình duyệt cần Blob thật; đối tượng { uri } chỉ app native hiểu, trên web sẽ bị gửi thành chữ.
  if (Platform.OS === 'web') {
    const image = await fetch(uri);
    if (!image.ok) throw new Error('Không thể đọc ảnh vừa chụp.');
    body.append('photo', await image.blob(), name);
  } else {
    body.append('photo', { uri, name, type: 'image/jpeg' } as unknown as Blob);
  }
  return body;
}

export async function submitReport(
  id: string,
  photos: Photos,
  note: string,
  checkedItems: string[],
) {
  const path = '/technician/jobs/' + id + '/report';
  async function upload(phase: Phase) {
    const ticket = technicianReportPhotoResponseSchema.parse(
      await api(path + '/photos', { method: 'POST', body: { phase } }),
    );
    if (!ticket.uploadUrl.startsWith(path + '/photos/')) throw new Error('Sai đường dẫn tải ảnh');
    const body = await photoForm(photos[phase], phase + '.jpg');
    await api(ticket.uploadUrl, { method: 'PUT', body });
    return ticket.objectKey;
  }
  const body = technicianJobReportRequestSchema.parse({
    checkedItems,
    beforePhotoKey: await upload('before'),
    afterPhotoKey: await upload('after'),
    note: note.trim() || undefined,
  });
  return technicianJobReportResponseSchema.parse(await api(path, { method: 'POST', body }));
}
