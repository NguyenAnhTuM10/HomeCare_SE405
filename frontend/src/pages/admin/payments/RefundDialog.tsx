import type { AdminPage, AdminPaymentItem, AdminRefundItem } from '@homecare/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, api } from '../../../lib/api-client';
import {
  clearAttempt,
  isFinalRefusal,
  readAttempt,
  saveAttempt,
  type RefundAttempt,
} from './refund-attempt';

const money = (value: number) => `${value.toLocaleString('vi-VN')} đ`;

/** HC-61: hoàn tiền có lý do. Lần gửi chưa rõ kết quả được gửi lại nguyên vẹn, không tạo khoản mới. */
export function RefundDialog({
  payment,
  adminId,
  onClose,
  onDone,
}: {
  payment: AdminPaymentItem;
  adminId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const client = useQueryClient();
  const [pending, setPending] = useState<RefundAttempt | null>(() =>
    readAttempt(localStorage, adminId, payment.id),
  );
  const [amount, setAmount] = useState(String(pending?.amount ?? ''));
  const [reason, setReason] = useState(pending?.reason ?? '');

  // Cho admin thấy khoản đã hoàn, kể cả khoản do người khác hoặc máy khác vừa tạo.
  const existing = useQuery({
    queryKey: ['admin', 'reconcile', 'refunds', { paymentId: payment.id }],
    queryFn: () =>
      api<AdminPage<AdminRefundItem>>('/payments/admin/refunds', {
        query: { paymentId: payment.id, pageSize: 100 },
      }),
    staleTime: 0,
  });
  const active = existing.data?.items.filter((item) => item.status !== 'FAILED') ?? [];
  const reserved = active.reduce((sum, item) => sum + item.amount, 0);
  const remaining = payment.amount - reserved;

  const refund = useMutation({
    mutationFn: (attempt: RefundAttempt) =>
      api('/payments/refunds', {
        method: 'POST',
        body: { bookingId: payment.bookingId, amount: attempt.amount, reason: attempt.reason },
        headers: { 'Idempotency-Key': attempt.key },
      }),
    onSuccess: () => {
      clearAttempt(localStorage, adminId, payment.id);
      onDone();
    },
    onError: (error) => {
      if (!isFinalRefusal(error)) return;
      clearAttempt(localStorage, adminId, payment.id);
      setPending(null);
    },
    // Khi báo lỗi, server vẫn có thể đã giữ khoản hoàn nên luôn tải lại danh sách.
    onSettled: () => client.invalidateQueries({ queryKey: ['admin', 'reconcile'] }),
  });

  const value = Number(amount);
  const valid =
    pending !== null ||
    (existing.isSuccess &&
      !existing.isFetching &&
      Number.isInteger(value) &&
      value > 0 &&
      value <= remaining &&
      reason.trim().length >= 3);

  const send = () => {
    // Lưu khóa trước khi gửi: tải lại trang giữa chừng vẫn tìm lại được đúng lần hoàn này.
    const attempt = pending ?? { key: crypto.randomUUID(), amount: value, reason: reason.trim() };
    saveAttempt(localStorage, adminId, payment.id, attempt);
    setPending(attempt);
    refund.mutate(attempt);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Hoàn tiền"
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-bold">Hoàn tiền giao dịch {payment.txnRef}</h2>
        <p className="mt-1 text-sm text-slate-600">
          {existing.isError
            ? 'Không tải được các khoản đã hoàn. Hãy đóng và mở lại.'
            : existing.isPending
              ? 'Đang kiểm tra các khoản đã hoàn…'
              : `Đã hoàn hoặc đang xử lý ${money(reserved)}, còn được hoàn tối đa ${money(remaining)}.`}
        </p>
        {pending && !refund.isPending && (
          <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            Lần hoàn {money(pending.amount)} trước đó chưa rõ kết quả. Bấm gửi lại để lấy kết quả
            của chính lần đó, hệ thống không tạo khoản hoàn mới.
          </p>
        )}
        <label className="mt-4 block text-sm font-semibold">
          Số tiền hoàn (VND)
          <input
            type="number"
            min={1}
            max={remaining}
            value={amount}
            disabled={pending !== null}
            onChange={(e) => setAmount(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-sm font-normal disabled:bg-slate-50"
          />
        </label>
        <label className="mt-3 block text-sm font-semibold">
          Lý do (bắt buộc, ghi audit)
          <textarea
            value={reason}
            disabled={pending !== null}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-sm font-normal disabled:bg-slate-50"
          />
        </label>
        {refund.error && (
          <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">
            {refund.error instanceof ApiError
              ? refund.error.message
              : 'Mất kết nối, chưa rõ kết quả hoàn tiền'}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={!valid || refund.isPending}
            onClick={send}
            className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {refund.isPending
              ? 'Đang gửi…'
              : pending
                ? 'Gửi lại để lấy kết quả'
                : 'Xác nhận hoàn tiền'}
          </button>
        </div>
      </div>
    </div>
  );
}
