import {
  banks,
  payWithdrawalSchema,
  rejectWithdrawalSchema,
  releaseWithdrawalSchema,
  type AdminWithdrawal,
  type WithdrawalStatus,
} from '@homecare/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, api } from '../../../lib/api-client';

const money = (value: number) => `${value.toLocaleString('vi-VN')} đ`;
const dateTime = (value: string) => new Date(value).toLocaleString('vi-VN');
const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Mất kết nối, vui lòng thử lại';

type Mode = 'pay' | 'reject' | 'release';
const statuses: Array<{ id: WithdrawalStatus; label: string }> = [
  { id: 'PENDING', label: 'Chờ chuyển khoản' },
  { id: 'PAID', label: 'Đã chuyển' },
  { id: 'REJECTED', label: 'Từ chối' },
];

/**
 * Duyệt rút tiền từ Ví (docs/specs/wallet.md mục 3). Nhận xử lý để thấy số tài khoản đầy đủ và khóa admin khác,
 * chuyển khoản ngoài hệ thống, rồi ghi mã giao dịch hoặc từ chối.
 */
export function Withdrawals({
  adminId,
  onNotice,
}: {
  adminId: string;
  onNotice: (text: string) => void;
}) {
  const client = useQueryClient();
  const [status, setStatus] = useState<WithdrawalStatus>('PENDING');
  const [dialog, setDialog] = useState<{ mode: Mode; row: AdminWithdrawal }>();
  const list = useQuery({
    queryKey: ['admin', 'withdrawals', status],
    queryFn: () => api<AdminWithdrawal[]>(`/admin/wallet/withdrawals?status=${status}`),
    // Admin khác có thể vừa nhận yêu cầu này nên không dùng dữ liệu cũ.
    staleTime: 0,
    refetchInterval: 15_000,
  });
  const claim = useMutation({
    mutationFn: ({ id }: AdminWithdrawal) =>
      api(`/admin/wallet/withdrawals/${id}/claim`, { method: 'POST' }),
    onSuccess: () => onNotice('Đã nhận xử lý. Chuyển khoản xong hãy nhập mã giao dịch.'),
    onSettled: () => client.invalidateQueries({ queryKey: ['admin', 'withdrawals'] }),
  });

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {statuses.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={status === id}
            onClick={() => setStatus(id)}
            className={`rounded-lg px-3 py-2 text-sm font-semibold ${
              status === id ? 'bg-slate-950 text-white' : 'border border-slate-200 bg-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {claim.error && (
        <p role="alert" className="text-sm font-semibold text-rose-600">
          {errorText(claim.error)}
        </p>
      )}
      {list.isError ? (
        <p role="alert" className="text-sm text-rose-600">
          Không tải được yêu cầu rút tiền.
        </p>
      ) : list.isLoading ? (
        <p className="text-sm text-slate-500">Đang tải…</p>
      ) : !list.data?.length ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
          Không có yêu cầu nào.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white px-4">
          {list.data.map((row) => (
            <Row
              key={row.id}
              row={row}
              mine={row.claim?.adminId === adminId}
              claiming={claim.isPending}
              onClaim={() => claim.mutate(row)}
              onOpen={(mode) => setDialog({ mode, row })}
            />
          ))}
        </ul>
      )}
      {dialog && (
        <DecisionDialog
          key={dialog.row.id + dialog.mode}
          mode={dialog.mode}
          row={dialog.row}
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

function Row({
  row,
  mine,
  claiming,
  onClaim,
  onOpen,
}: {
  row: AdminWithdrawal;
  mine: boolean;
  claiming: boolean;
  onClaim: () => void;
  onOpen: (mode: Mode) => void;
}) {
  const dark = 'rounded-lg bg-slate-950 px-3 py-2 text-xs font-semibold text-white';
  const light = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold';
  const pending = row.status === 'PENDING';
  return (
    <li className="flex flex-wrap items-center gap-3 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          {money(row.amount)} · {row.ownerName}
        </p>
        <p className="text-slate-700">
          {banks[row.bankCode]} ·{' '}
          <span className="font-mono">{row.accountNumber ?? `•••• ${row.accountLast4}`}</span> ·{' '}
          {row.accountName}
        </p>
        <p className="text-xs text-slate-500">
          Gửi lúc {dateTime(row.createdAt)}
          {row.decidedAt && ` · Xong lúc ${dateTime(row.decidedAt)}`}
          {row.reference && ` · Mã giao dịch ${row.reference}`}
          {row.note && ` · Lý do: ${row.note}`}
        </p>
        {pending && row.claim && (
          <p className="text-xs font-semibold text-amber-700">
            {mine ? 'Bạn' : 'Quản trị viên khác'} đang xử lý từ {dateTime(row.claim.claimedAt)}
          </p>
        )}
      </div>
      {pending && !row.claim && (
        <button type="button" disabled={claiming} onClick={onClaim} className={dark}>
          Nhận xử lý
        </button>
      )}
      {pending && mine && (
        <>
          <button type="button" onClick={() => onOpen('pay')} className={dark}>
            Đã chuyển khoản
          </button>
          <button type="button" onClick={() => onOpen('reject')} className={light}>
            Từ chối
          </button>
        </>
      )}
      {pending && row.claim && (
        <button type="button" onClick={() => onOpen('release')} className={light}>
          Bỏ nhận
        </button>
      )}
    </li>
  );
}

const dialogs: Record<Mode, { title: string; hint: string; done: string }> = {
  pay: {
    title: 'Xác nhận đã chuyển khoản',
    hint: 'Chỉ xác nhận khi tiền đã chuyển. Thao tác này không hoàn tác được.',
    done: 'Đã ghi nhận chuyển khoản rút tiền.',
  },
  reject: {
    title: 'Từ chối rút tiền',
    hint: 'Chỉ từ chối khi chưa chuyển khoản. Tiền trở lại Ví ngay và khách đọc được lý do.',
    done: 'Đã từ chối, tiền đã trở lại Ví của khách.',
  },
  release: {
    title: 'Bỏ nhận xử lý',
    hint: 'Chỉ bỏ nhận khi chắc chắn chưa ai chuyển khoản cho khách.',
    done: 'Đã bỏ nhận. Admin khác có thể nhận yêu cầu này.',
  },
};

function DecisionDialog({
  mode,
  row,
  onClose,
  onDone,
}: {
  mode: Mode;
  row: AdminWithdrawal;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const client = useQueryClient();
  const [text, setText] = useState('');
  const { title, hint, done } = dialogs[mode];
  // Dùng đúng schema của server để nút chỉ mở khi dữ liệu gửi đi hợp lệ.
  const body =
    mode === 'pay'
      ? payWithdrawalSchema.safeParse({ reference: text })
      : mode === 'reject'
        ? rejectWithdrawalSchema.safeParse({ note: text })
        : releaseWithdrawalSchema.safeParse({ note: text, claimedAt: row.claim?.claimedAt });
  const save = useMutation({
    mutationFn: () =>
      api(`/admin/wallet/withdrawals/${row.id}/${mode}`, { method: 'POST', body: body.data }),
    onSuccess: () => onDone(done),
    onSettled: () => client.invalidateQueries({ queryKey: ['admin', 'withdrawals'] }),
  });
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-bold">
          {title} {money(row.amount)}
        </h2>
        <p className="mt-1 text-sm text-slate-600">{hint}</p>
        <label className="mt-4 block text-sm font-semibold">
          {mode === 'pay' ? 'Mã giao dịch ngân hàng' : 'Lý do'}
          <input
            value={text}
            maxLength={mode === 'pay' ? 64 : 500}
            onChange={(e) => setText(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-sm font-normal"
          />
          {mode === 'pay' && (
            <span className="text-xs font-normal text-slate-500">
              4 đến 64 ký tự chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.
            </span>
          )}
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
