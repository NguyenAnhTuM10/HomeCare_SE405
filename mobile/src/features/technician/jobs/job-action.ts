/**
 * Điều phối lệnh có Idempotency-Key từ chi tiết công việc của KTV.
 * HC-102 và HC-105 dùng chung cơ chế khóa và thử lại lệnh.
 * HC-118: ca bảo hành làm lại dùng bước tiến độ chung và bỏ luồng báo giá, thu tiền.
 */
import type { Onsite, TechnicianJob, TechnicianJobTransition } from '@homecare/shared';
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

// HC-118, docs/specs/luong-nghiep-vu.md mục 5.8: ca làm lại miễn phí bắt đầu ngay khi đến nơi.
// Ca sửa chữa thường vẫn cần khách duyệt báo giá trước khi bắt đầu.
export function jobDetailActions(
  {
    status,
    warrantyRedo,
    serviceDomain,
  }: Pick<TechnicianJob, 'status' | 'warrantyRedo'> & Partial<Pick<TechnicianJob, 'serviceDomain'>>,
  onsite: Onsite | null,
) {
  // Spec resale §6.2: bắt đầu kiểm định trước khi nộp phiếu, không cần duyệt báo giá.
  const isResaleInspection = serviceDomain === 'INSPECTION';
  const canAdvance =
    status !== 'ARRIVED' ||
    warrantyRedo ||
    isResaleInspection ||
    (onsite !== null && (!onsite.repair || onsite.quote?.approved === true));
  return {
    next: canAdvance ? nextSteps[status] : null,
    showOnsite:
      !warrantyRedo && !isResaleInspection && (status === 'ARRIVED' || status === 'IN_PROGRESS'),
    showInspectionReport: isResaleInspection && status === 'IN_PROGRESS',
    showCollection: !warrantyRedo && (status === 'WORK_DONE' || status === 'COMPLETED'),
  };
}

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
