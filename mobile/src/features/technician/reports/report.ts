import {
  technicianJobReportRequestSchema,
  technicianReportPhotoResponseSchema,
  technicianJobReportResponseSchema,
} from '@homecare/shared';
import { api } from '@/lib/api-client';

export type Phase = 'before' | 'after';
export type Photos = Record<Phase, string>;

export async function submitReport(id: string, photos: Photos, note: string) {
  const path = '/technician/jobs/' + id + '/report';
  async function upload(phase: Phase) {
    const ticket = technicianReportPhotoResponseSchema.parse(
      await api(path + '/photos', { method: 'POST', body: { phase } }),
    );
    if (!ticket.uploadUrl.startsWith(path + '/photos/')) throw new Error('Sai đường dẫn tải ảnh');
    const body = new FormData();
    body.append('photo', {
      uri: photos[phase],
      name: phase + '.jpg',
      type: 'image/jpeg',
    } as unknown as Blob);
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
