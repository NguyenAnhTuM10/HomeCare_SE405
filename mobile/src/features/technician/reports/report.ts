import {
  technicianJobReportRequestSchema,
  type TechnicianJob,
  technicianReportPhotoResponseSchema,
  technicianJobReportResponseSchema,
} from '@homecare/shared';
import { Platform } from 'react-native';
import { api } from '@/lib/api-client';

export type Phase = 'before' | 'after';
export type Photos = Record<Phase, string>;

// HC-54: tham số điều hướng chỉ được chọn trong các job đang thực hiện của KTV.
export function findReportJob<T extends Pick<TechnicianJob, 'id' | 'status'>>(
  jobs: T[],
  bookingId: string,
) {
  return jobs.find((job) => job.id === bookingId && job.status === 'IN_PROGRESS');
}

export async function submitReport(id: string, photos: Photos, note: string) {
  const path = '/technician/jobs/' + id + '/report';
  async function upload(phase: Phase) {
    const ticket = technicianReportPhotoResponseSchema.parse(
      await api(path + '/photos', { method: 'POST', body: { phase } }),
    );
    if (!ticket.uploadUrl.startsWith(path + '/photos/')) throw new Error('Sai đường dẫn tải ảnh');
    const body = new FormData();
    // HC-54: trình duyệt cần Blob thật để gửi cùng trường multipart như app native.
    if (Platform.OS === 'web') {
      const image = await fetch(photos[phase]);
      if (!image.ok) throw new Error('Không thể đọc ảnh báo cáo.');
      body.append('photo', await image.blob(), phase + '.jpg');
    } else {
      body.append('photo', {
        uri: photos[phase],
        name: phase + '.jpg',
        type: 'image/jpeg',
      } as unknown as Blob);
    }
    await api(ticket.uploadUrl, { method: 'PUT', body });
    return ticket.objectKey;
  }
  const body = technicianJobReportRequestSchema.parse({
    beforePhotoKey: await upload('before'),
    afterPhotoKey: await upload('after'),
    note: note.trim() || undefined,
  });
  return technicianJobReportResponseSchema.parse(await api(path, { method: 'POST', body }));
}
