/**
 * Điều phối lệnh có Idempotency-Key từ chi tiết công việc của KTV.
 * HC-102 và HC-105 dùng chung cơ chế khóa và thử lại lệnh.
 */
import type { Onsite, TechnicianJob } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { ApiError } from '@/lib/api-client';

// HC-102 mục Giao tiếp với app: từ chối báo giá bổ sung vẫn giữ việc đang thực hiện.
export function canFinishInspection(status: TechnicianJob['status'], onsite: Onsite | null) {
  return status === 'ARRIVED' && onsite?.repair === true && onsite.quote?.approved === false;
}

export type JobActionAttempt = { busy: boolean; key?: string };

export async function runJobAction(
  attempt: JobActionAttempt,
  submit: (key: string) => Promise<unknown>,
  reload: () => Promise<unknown>,
) {
  // Khóa ref trước khi gửi vì hai lần bấm có thể đến trước khi React vô hiệu hóa nút.
  if (attempt.busy) return;
  attempt.busy = true;
  try {
    await submit((attempt.key ??= randomUUID()));
    attempt.key = undefined;
  } catch (failure) {
    // Giống shouldDiscardPaymentKey: giữ key khi server có thể đã nhận hoặc đang xử lý lệnh.
    if (
      failure instanceof ApiError &&
      failure.status >= 400 &&
      failure.status < 500 &&
      failure.code !== 'IDEMPOTENCY_IN_PROGRESS'
    ) {
      attempt.key = undefined;
    }
    throw failure;
  } finally {
    // PAY-6: luôn đọc lại trạng thái vì phản hồi lỗi vẫn có thể đến sau khi server ghi nhận.
    try {
      await reload();
    } finally {
      attempt.busy = false;
    }
  }
}
