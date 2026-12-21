/**
 * Tầng dữ liệu HC-99 cho POST /disputes/photos và POST /disputes.
 * Ảnh JPEG đi thẳng tới URL đã ký, không gửi token của app sang kho ảnh.
 */
import type { CreateDisputeInput, Dispute, DisputePhotoUpload } from '@homecare/shared';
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
    const { photoKey, uploadUrl } = await api<DisputePhotoUpload>('/disputes/photos', {
      method: 'POST',
    });
    const blob = await (await fetch(uri)).blob();
    try {
      const response = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: blob,
      });
      if (!response.ok) throw new Error('Không tải được ảnh');
      attempt.photoKeys.push(photoKey);
    } finally {
      if ('close' in blob && typeof blob.close === 'function') blob.close();
    }
  }
  const body: CreateDisputeInput = { ...input, photoKeys: attempt.photoKeys };
  return api<Dispute>('/disputes', { method: 'POST', body, idempotencyKey: attempt.key });
}
