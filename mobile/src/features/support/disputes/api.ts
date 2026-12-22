/**
 * Tầng dữ liệu HC-99 cho POST /disputes/photos và POST /disputes.
 * Ảnh đi qua API dạng multipart (HC-115), app không gọi thẳng kho ảnh.
 */
import type { CreateDisputeInput, Dispute, DisputePhotoUpload } from '@homecare/shared';
import { photoForm } from '../../technician/reports/report';
import { api } from '@/lib/api-client';
import type { Attempt } from './state';

export async function submitDispute(
  input: Omit<CreateDisputeInput, 'photoKeys'>,
  uris: string[],
  attempt: Attempt,
) {
  // Server kiểm tra sự tồn tại của từng ảnh trước khi nhận đơn. Tải tuần tự
  // để giới hạn bộ nhớ và tiếp tục từ ảnh chưa thành công khi mạng gián đoạn.
  for (const uri of uris.slice(attempt.photoKeys.length)) {
    const { photoKey } = await api<DisputePhotoUpload>('/disputes/photos', {
      method: 'POST',
      body: await photoForm(uri, 'dispute.jpg'),
    });
    attempt.photoKeys.push(photoKey);
  }
  const body: CreateDisputeInput = { ...input, photoKeys: attempt.photoKeys };
  return api<Dispute>('/disputes', { method: 'POST', body, idempotencyKey: attempt.key });
}
