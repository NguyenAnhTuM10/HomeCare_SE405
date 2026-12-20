/**
 * HC-78: quy tắc xử lý dữ liệu từ /admin/disputes và /support/tickets.
 * Dùng chung cho biểu mẫu, phản hồi HTTP và tin nhắn realtime.
 */
import {
  resolveDisputeSchema,
  type Dispute,
  type ResolveDisputeInput,
  type SupportMessage,
} from '@homecare/shared';

const errors: Record<string, string> = {
  DISPUTE_INVALID_TRANSITION: 'Trạng thái khiếu nại đã thay đổi. Vui lòng kiểm tra lại.',
  DISPUTE_REFUND_IN_PROGRESS:
    'Khoản hoàn đang được xử lý — chỉ có thể gửi lại đúng số tiền đã chọn',
  REFUND_AMOUNT_EXCEEDED: 'Số tiền hoàn vượt quá số tiền còn có thể hoàn.',
  REFUND_NOT_ALLOWED: 'Không thể hoàn tiền cho lịch này.',
  VALIDATION_FAILED: 'Dữ liệu không hợp lệ. Vui lòng kiểm tra lại.',
  SUPPORT_TICKET_RESOLVED: 'Ticket đã đóng, không thể gửi tin nhắn.',
  IDEMPOTENCY_KEY_REUSED: 'Quyết định đã thay đổi. Hãy mở lại hộp thoại để xác nhận.',
  NOT_FOUND: 'Không tìm thấy dữ liệu yêu cầu.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
};
export function errorMessage(code?: string) {
  return code && Object.hasOwn(errors, code)
    ? errors[code]!
    : 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.';
}

export function actionsFor({ status, outcome }: Pick<Dispute, 'status' | 'outcome'>) {
  // Khi server giữ chỗ khoản hoàn, từ chối hay đổi quyết định sẽ gây 409 DISPUTE_REFUND_IN_PROGRESS.
  const locked = status === 'REVIEWING' && outcome === 'REFUND';
  return {
    review: status === 'OPEN',
    resolve: status === 'REVIEWING',
    reject: status === 'OPEN' || (status === 'REVIEWING' && !locked),
    locked,
  };
}

export function resolution(outcome: ResolveDisputeInput['outcome'], amount: string, note: string) {
  // Số tiền chỉ là đề xuất. Server đối chiếu các khoản đã hoàn để tổng hoàn không vượt số đã trả.
  return resolveDisputeSchema.safeParse({
    outcome,
    note,
    ...(outcome === 'REFUND' ? { refundAmount: /^\d+$/.test(amount) ? Number(amount) : NaN } : {}),
  });
}

export function mergeMessages(messages: SupportMessage[], incoming: SupportMessage) {
  // REST và socket có thể trả cùng một tin, kể cả khi sự kiện đến muộn.
  if (messages.some((m) => m.id === incoming.id)) return messages;
  return [incoming, ...messages].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
