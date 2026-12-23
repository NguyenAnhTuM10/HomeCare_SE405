import {
  confirmManualRefundSchema,
  releaseManualRefundSchema,
  type PendingRefund,
} from '@homecare/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, api } from '../../../lib/api-client';

const money = (value: number) => `${value.toLocaleString('vi-VN')} đ`;
const dateTime = (value: string) => new Date(value).toLocaleString('vi-VN');
const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Mất kết nối, vui lòng thử lại';

type Mode = 'confirm' | 'release';

/**
 * HC-127 trên màn đối soát HC-61: khoản hoàn cổng chưa xác nhận.
 * Nhận xử lý để khóa đường qua cổng, chuyển khoản ngoài hệ thống, rồi xác nhận bằng mã chuyển khoản.
 */
export function ManualRefunds({
  adminId,
  onNotice,
}: {
  adminId: string;
  onNotice: (text: string) => void;
}) {
  const client = useQueryClient();
  const [dialog, setDialog] = useState<{ mode: Mode; refund: PendingRefund; key: string }>();
  const pending = useQuery({
    queryKey: ['admin', 'reconcile', 'pending-refunds'],
    queryFn: () => api<PendingRefund[]>('/payments/refunds/pending'),
    // Admin khác có thể vừa nhận khoản này nên không dùng dữ liệu cũ.
    staleTime: 0,
    refetchInterval: 15_000,
  });
  const claim = useMutation({
    mutationFn: (refund: PendingRefund) =>
      api(`/payments/refunds/${refund.refundId}/manual/claim`, { method: 'POST' }),
    onSuccess: () => onNotice('Đã nhận xử lý. Đường hoàn qua cổng của khoản này đã khóa.'),
    onSettled: () => client.invalidateQueries({ queryKey: ['admin', 'reconcile'] }),
  });

  if (pending.isError)
    return (
      <p role="alert" className="text-sm text-rose-600">
        Không tải được khoản hoàn cần xử lý tay.
      </p>
    );
  if (!pending.data?.length) return null;

  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
      <h2 className="font-bold">Cổng chưa xác nhận, cần xử lý tay</h2>
      <p className="mt-1 text-sm text-amber-900">
        Nhận xử lý sau lần gửi cổng gần nhất ít nhất 1 phút. Trước khi chuyển khoản, hãy kiểm tra
        với cổng rằng khoản này chưa được hoàn, nếu không khách có thể nhận tiền hai lần.
      </p>
      {claim.error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">
          {errorText(claim.error)}
        </p>
      )}
      <ul className="mt-3 divide-y divide-amber-200">
        {pending.data.map((refund) => {
          const mine = refund.manualClaim?.adminId === adminId;
          const open = (mode: Mode) => setDialog({ mode, refund, key: crypto.randomUUID() });
          return (
            <li key={refund.refundId} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {money(refund.amount)} · {refund.reason}
                </p>
                <p className="break-all text-xs text-slate-600">
                  Lịch {refund.bookingId} · Mã cổng {refund.providerTransactionNo ?? '—'} · Tạo{' '}
                  {dateTime(refund.createdAt)}
                </p>
                {refund.manualClaim && (
                  <p className="text-xs font-semibold text-amber-900">
                    {mine ? 'Bạn' : 'Quản trị viên khác'} đang xử lý từ{' '}
                    {dateTime(refund.manualClaim.claimedAt)}
                  </p>
                )}
              </div>
              {!refund.manualClaim && (
                <button
                  type="button"
                  disabled={claim.isPending}
                  onClick={() => claim.mutate(refund)}
                  className="rounded-lg bg-slate-950 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  Nhận xử lý
                </button>
              )}
              {mine && (
                <button
                  type="button"
                  onClick={() => open('confirm')}
                  className="rounded-lg bg-slate-950 px-3 py-2 text-xs font-semibold text-white"
                >
                  Xác nhận đã chuyển khoản
                </button>
              )}
              {refund.manualClaim && (
                <button
                  type="button"
                  onClick={() => open('release')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                >
                  Bỏ nhận
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {dialog && (
        <ManualRefundDialog
          key={dialog.key}
          mode={dialog.mode}
          refund={dialog.refund}
          idempotencyKey={dialog.key}
          onClose={() => setDialog(undefined)}
          onDone={(text) => {
            setDialog(undefined);
            onNotice(text);
          }}
        />
      )}
    </section>
  );
}

function ManualRefundDialog({
  mode,
  refund,
  idempotencyKey,
  onClose,
  onDone,
}: {
  mode: Mode;
  refund: PendingRefund;
  idempotencyKey: string;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const client = useQueryClient();
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const confirming = mode === 'confirm';
  // Dùng đúng schema của server để nút chỉ mở khi dữ liệu gửi đi hợp lệ.
  const body = confirming
    ? confirmManualRefundSchema.safeParse({ reference, note })
    : releaseManualRefundSchema.safeParse({ note, claimedAt: refund.manualClaim?.claimedAt });
  const save = useMutation({
    mutationFn: () =>
      api(`/payments/refunds/${refund.refundId}/manual${confirming ? '' : '/release'}`, {
        method: 'POST',
        body: body.data,
        headers: confirming ? { 'Idempotency-Key': idempotencyKey } : undefined,
      }),
    onSuccess: () =>
      onDone(
        confirming
          ? 'Đã ghi nhận chuyển khoản hoàn tiền.'
          : 'Đã bỏ nhận. Khoản này có thể hoàn qua cổng trở lại.',
      ),
    onSettled: () => client.invalidateQueries({ queryKey: ['admin', 'reconcile'] }),
  });
  const title = confirming ? 'Xác nhận đã chuyển khoản' : 'Bỏ nhận xử lý';
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-bold">
          {title} {money(refund.amount)}
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          {confirming
            ? 'Chỉ xác nhận khi tiền đã chuyển cho khách. Thao tác này không hoàn tác được.'
            : 'Chỉ bỏ nhận khi chắc chắn chưa ai chuyển khoản cho khách.'}
        </p>
        {confirming && (
          <label className="mt-4 block text-sm font-semibold">
            Mã chuyển khoản
            <input
              value={reference}
              maxLength={64}
              onChange={(e) => setReference(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-sm font-normal"
            />
            <span className="text-xs font-normal text-slate-500">
              4 đến 64 ký tự chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.
            </span>
          </label>
        )}
        <label className="mt-3 block text-sm font-semibold">
          Lý do (bắt buộc, ghi audit)
          <textarea
            value={note}
            maxLength={500}
            rows={3}
            onChange={(e) => setNote(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-sm font-normal"
          />
        </label>
        {save.error && (
          <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">
            {errorText(save.error)}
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
            disabled={!body.success || save.isPending}
            onClick={() => save.mutate()}
            className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {save.isPending ? 'Đang gửi…' : title}
          </button>
        </div>
      </div>
    </div>
  );
}
