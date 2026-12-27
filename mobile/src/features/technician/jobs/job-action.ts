/**
 * Điều phối lệnh có Idempotency-Key từ chi tiết công việc của KTV.
 * HC-105: khóa và thử lại lệnh thu tiền.
 * Giá chốt lúc đặt nên ca nào cũng đến nơi là bắt đầu làm, không có bước báo giá tại nhà.
 */
import type { TechnicianJob, TechnicianJobTransition } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { ApiError } from '@/lib/api-client';

const nextSteps = {
  OFFERED: { to: 'ASSIGNED', label: 'Nhận công việc' },
  ASSIGNED: { to: 'EN_ROUTE', label: 'Đang di chuyển' },
  EN_ROUTE: { to: 'ARRIVED', label: 'Xác nhận đã đến nơi' },
  ARRIVED: { to: 'IN_PROGRESS', label: 'Bắt đầu thực hiện' },
  IN_PROGRESS: null,
  WORK_DONE: null,
  COMPLETED: null,
  CANCELLED: null,
} satisfies Record<
  TechnicianJob['status'],
  { to: TechnicianJobTransition['to']; label: string } | null
>;

export function jobDetailActions({
  status,
  warrantyRedo,
  serviceDomain,
}: Pick<TechnicianJob, 'status' | 'warrantyRedo'> & Partial<Pick<TechnicianJob, 'serviceDomain'>>) {
  return {
    next: nextSteps[status],
    // Spec resale §11: ca kiểm định có phiếu riêng, mở sau khi bấm bắt đầu.
    showInspectionReport: serviceDomain === 'INSPECTION' && status === 'IN_PROGRESS',
    // Từ lúc nhận việc, thợ cần biết khách đã trả trước hay phải thu tiền mặt. Ca làm lại bảo hành miễn phí.
    showCollection: !warrantyRedo && status !== 'OFFERED' && status !== 'CANCELLED',
  };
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
