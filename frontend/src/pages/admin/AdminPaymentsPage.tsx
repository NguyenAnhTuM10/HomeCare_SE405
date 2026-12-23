import type {
  AdminLedgerItem,
  AdminPage,
  AdminPaymentEventItem,
  AdminPaymentItem,
  AdminRefundItem,
  AdminWeeklyPayouts,
} from '@homecare/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { ApiError, api } from '../../lib/api-client';

type Tab = 'payments' | 'events' | 'refunds' | 'ledger' | 'payouts';

const PAGE_SIZE = 20;
const money = (value: number) => `${value.toLocaleString('vi-VN')} đ`;
const dateTime = (value: string | null) => (value ? new Date(value).toLocaleString('vi-VN') : '—');

const paymentStatusLabel: Record<string, string> = {
  PENDING: 'Chờ thanh toán',
  SUCCEEDED: 'Thành công',
  FAILED: 'Thất bại',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn',
  REFUNDED: 'Đã hoàn tiền',
};

const refundStatusLabel: Record<string, string> = {
  PENDING: 'Đang xử lý',
  SUCCEEDED: 'Đã hoàn',
  FAILED: 'Thất bại',
};

const ledgerStatusLabel: Record<string, string> = {
  PENDING: 'Đang chờ',
  AVAILABLE: 'Khả dụng',
  HELD: 'Đang giữ',
};

const ledgerKindLabel: Record<string, string> = {
  EARNING: 'Thu nhập',
  REFUND_RECOVERY: 'Thu hồi hoàn tiền',
  CASH_SETTLEMENT: 'Tất toán tiền mặt',
  CANCELLATION_FEE: 'Phí hủy muộn',
  PAYOUT: 'Chi trả tuần',
  TOP_UP: 'Nạp tiền',
};

const statusTone = (status: string) =>
  status === 'SUCCEEDED' || status === 'AVAILABLE'
    ? 'bg-emerald-50 text-emerald-700'
    : status === 'HELD' || status === 'PENDING'
      ? 'bg-amber-50 text-amber-700'
      : 'bg-rose-50 text-rose-700';

function Pagination({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="flex items-center justify-between text-sm text-slate-600">
      <span>Tổng: {total}</span>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 disabled:opacity-40"
        >
          Trước
        </button>
        <span className="px-2 py-1.5">
          {page}/{totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onChange(page + 1)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 disabled:opacity-40"
        >
          Sau
        </button>
      </div>
    </div>
  );
}

function Select({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  label: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function TableShell({ headers, children }: { headers: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full min-w-[820px] text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            {headers.map((header) => (
              <th key={header} className="px-4 py-3">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
    </div>
  );
}

export function AdminPaymentsPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('payments');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('');
  const [signatureValid, setSignatureValid] = useState('');
  const [refundStatus, setRefundStatus] = useState('');
  const [ledgerStatus, setLedgerStatus] = useState('');
  const [ledgerKind, setLedgerKind] = useState('');
  const [ledgerTechnician, setLedgerTechnician] = useState('');
  const [refundTarget, setRefundTarget] = useState<AdminPaymentItem | null>(null);
  // Tạo một khóa mỗi lần mở hộp thoại. Bấm lại sau lỗi mạng dùng cùng khóa để không hoàn hai lần.
  const [refundKey, setRefundKey] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [notice, setNotice] = useState('');

  const resetPage = () => {
    setPage(1);
    setNotice('');
  };

  const payments = useQuery({
    queryKey: ['admin', 'reconcile', 'payments', { status, method, page }],
    queryFn: () =>
      api<AdminPage<AdminPaymentItem>>('/payments/admin/payments', {
        query: {
          status: status || undefined,
          method: method || undefined,
          page,
          pageSize: PAGE_SIZE,
        },
      }),
    placeholderData: keepPreviousData,
    enabled: tab === 'payments',
  });

  const events = useQuery({
    queryKey: ['admin', 'reconcile', 'events', { signatureValid, page }],
    queryFn: () =>
      api<AdminPage<AdminPaymentEventItem>>('/payments/admin/payment-events', {
        query: {
          signatureValid: signatureValid || undefined,
          page,
          pageSize: PAGE_SIZE,
        },
      }),
    placeholderData: keepPreviousData,
    enabled: tab === 'events',
  });

  const refunds = useQuery({
    queryKey: ['admin', 'reconcile', 'refunds', { refundStatus, page }],
    queryFn: () =>
      api<AdminPage<AdminRefundItem>>('/payments/admin/refunds', {
        query: {
          status: refundStatus || undefined,
          page,
          pageSize: PAGE_SIZE,
        },
      }),
    placeholderData: keepPreviousData,
    enabled: tab === 'refunds',
  });

  const ledger = useQuery({
    queryKey: [
      'admin',
      'reconcile',
      'ledger',
      { ledgerStatus, ledgerKind, ledgerTechnician, page },
    ],
    queryFn: () =>
      api<AdminPage<AdminLedgerItem>>('/payments/admin/ledger', {
        query: {
          status: ledgerStatus || undefined,
          kind: ledgerKind || undefined,
          technicianId: ledgerTechnician.trim() || undefined,
          page,
          pageSize: PAGE_SIZE,
        },
      }),
    placeholderData: keepPreviousData,
    enabled: tab === 'ledger',
  });

  const payouts = useQuery({
    queryKey: ['admin', 'reconcile', 'payouts'],
    queryFn: () => api<AdminWeeklyPayouts>('/payments/admin/payouts'),
    enabled: tab === 'payouts',
  });

  const refund = useMutation({
    mutationFn: (input: { bookingId: string; amount: number; reason: string }) =>
      api('/payments/refunds', {
        method: 'POST',
        body: input,
        headers: { 'Idempotency-Key': refundKey },
      }),
    onSuccess: () => {
      setRefundTarget(null);
      setRefundAmount('');
      setRefundReason('');
      setNotice('Đã gửi yêu cầu hoàn tiền. Hệ thống ghi nhận lý do và audit.');
    },
    // Khi báo lỗi, server vẫn có thể đã giữ khoản hoàn ở trạng thái đang xử lý nên luôn tải lại danh sách.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['admin', 'reconcile'] }),
  });

  const transfer = useMutation({
    mutationFn: (input: { technicianId: string; weekStart: string; balanceRevision: string }) =>
      api(`/payments/payouts/${input.technicianId}/transferred`, {
        method: 'POST',
        body: { weekStart: input.weekStart, balanceRevision: input.balanceRevision },
        headers: { 'Idempotency-Key': crypto.randomUUID() },
      }),
    onSuccess: () => {
      setNotice('Đã đánh dấu chuyển tiền cho kỹ thuật viên.');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'reconcile'] });
    },
  });

  const refresh = () => {
    if (tab === 'events') void events.refetch();
    else if (tab === 'refunds') void refunds.refetch();
    else if (tab === 'ledger') void ledger.refetch();
    else if (tab === 'payouts') void payouts.refetch();
    else void payments.refetch();
  };

  const loading =
    (tab === 'payments' && payments.isLoading) ||
    (tab === 'events' && events.isLoading) ||
    (tab === 'refunds' && refunds.isLoading) ||
    (tab === 'ledger' && ledger.isLoading) ||
    (tab === 'payouts' && payouts.isLoading);

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'payments', label: 'Giao dịch' },
    { id: 'events', label: 'IPN' },
    { id: 'refunds', label: 'Hoàn tiền' },
    { id: 'ledger', label: 'Sổ cái KTV' },
    { id: 'payouts', label: 'Chi trả tuần' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Đối soát thanh toán</h1>
          <p className="text-sm text-slate-500">
            Chỉ xem và điều chỉnh qua hoàn tiền có lý do; không sửa số tiền trực tiếp.
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50"
        >
          <RefreshCw size={16} /> Làm mới
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tab === item.id}
            onClick={() => {
              setTab(item.id);
              resetPage();
            }}
            className={
              'rounded-lg border px-3 py-1.5 text-sm font-semibold ' +
              (tab === item.id
                ? 'border-slate-950 bg-slate-950 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50')
            }
          >
            {item.label}
          </button>
        ))}
      </div>

      {notice && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          {notice}
        </p>
      )}
      {transfer.error && (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {transfer.error instanceof ApiError
            ? transfer.error.message
            : 'Không chuyển được khoản chi trả'}
        </p>
      )}

      {tab === 'payments' && (
        <>
          <div className="flex flex-wrap gap-2">
            <Select
              label="Trạng thái giao dịch"
              value={status}
              onChange={(value) => {
                setStatus(value);
                resetPage();
              }}
              options={[
                { value: '', label: 'Tất cả trạng thái' },
                ...Object.entries(paymentStatusLabel).map(([value, label]) => ({ value, label })),
              ]}
            />
            <Select
              label="Phương thức"
              value={method}
              onChange={(value) => {
                setMethod(value);
                resetPage();
              }}
              options={[
                { value: '', label: 'Tất cả phương thức' },
                { value: 'GATEWAY', label: 'Cổng thanh toán' },
                { value: 'CASH', label: 'Tiền mặt' },
              ]}
            />
          </div>
          {payments.error ? (
            <p role="alert" className="text-sm text-rose-600">
              Không tải được giao dịch.
            </p>
          ) : (
            <TableShell
              headers={[
                'Tạo lúc',
                'Mã giao dịch',
                'Booking',
                'Số tiền',
                'Phương thức',
                'Trạng thái',
                '',
              ]}
            >
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center">
                    <Loader2 className="mx-auto animate-spin text-slate-400" />
                  </td>
                </tr>
              ) : (
                payments.data?.items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3 text-slate-500">{dateTime(item.createdAt)}</td>
                    <td className="px-4 py-3 font-mono text-xs">{item.txnRef}</td>
                    <td className="px-4 py-3 font-mono text-xs">{item.bookingId}</td>
                    <td className="px-4 py-3 font-semibold">{money(item.amount)}</td>
                    <td className="px-4 py-3">{item.method === 'CASH' ? 'Tiền mặt' : 'Cổng'}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-bold ${statusTone(item.status)}`}
                      >
                        {paymentStatusLabel[item.status] ?? item.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {item.status === 'SUCCEEDED' && (
                        <button
                          type="button"
                          onClick={() => {
                            setRefundTarget(item);
                            setRefundKey(crypto.randomUUID());
                            setRefundAmount(String(item.amount));
                            setRefundReason('');
                            refund.reset();
                          }}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
                        >
                          Hoàn tiền
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
              {!loading && payments.data?.items.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Không có giao dịch phù hợp.
                  </td>
                </tr>
              )}
            </TableShell>
          )}
          {payments.data && (
            <Pagination page={page} total={payments.data.total} onChange={setPage} />
          )}
        </>
      )}

      {tab === 'events' && (
        <>
          <div className="flex flex-wrap gap-2">
            <Select
              label="Chữ ký IPN"
              value={signatureValid}
              onChange={(value) => {
                setSignatureValid(value);
                resetPage();
              }}
              options={[
                { value: '', label: 'Tất cả IPN' },
                { value: 'true', label: 'Chữ ký hợp lệ' },
                { value: 'false', label: 'Sai chữ ký' },
              ]}
            />
          </div>
          {events.error ? (
            <p role="alert" className="text-sm text-rose-600">
              Không tải được IPN.
            </p>
          ) : (
            <TableShell headers={['Nhận lúc', 'Provider', 'Payment', 'Chữ ký', 'Payload']}>
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center">
                    <Loader2 className="mx-auto animate-spin text-slate-400" />
                  </td>
                </tr>
              ) : (
                events.data?.items.map((event) => (
                  <tr key={event.id}>
                    <td className="px-4 py-3 text-slate-500">{dateTime(event.createdAt)}</td>
                    <td className="px-4 py-3">{event.provider}</td>
                    <td className="px-4 py-3 font-mono text-xs">{event.paymentId ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                          event.signatureValid
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {event.signatureValid ? 'Hợp lệ' : 'Sai chữ ký'}
                      </span>
                    </td>
                    <td className="max-w-md truncate px-4 py-3 font-mono text-xs text-slate-600">
                      {JSON.stringify(event.payload)}
                    </td>
                  </tr>
                ))
              )}
            </TableShell>
          )}
          {events.data && <Pagination page={page} total={events.data.total} onChange={setPage} />}
        </>
      )}

      {tab === 'refunds' && (
        <>
          <div className="flex flex-wrap gap-2">
            <Select
              label="Trạng thái hoàn tiền"
              value={refundStatus}
              onChange={(value) => {
                setRefundStatus(value);
                resetPage();
              }}
              options={[
                { value: '', label: 'Tất cả khoản hoàn' },
                ...Object.entries(refundStatusLabel).map(([value, label]) => ({ value, label })),
              ]}
            />
          </div>
          {refunds.error ? (
            <p role="alert" className="text-sm text-rose-600">
              Không tải được khoản hoàn.
            </p>
          ) : (
            <TableShell
              headers={['Tạo lúc', 'Payment', 'Số tiền', 'Lý do', 'Trạng thái', 'Hoàn tất lúc']}
            >
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center">
                    <Loader2 className="mx-auto animate-spin text-slate-400" />
                  </td>
                </tr>
              ) : (
                refunds.data?.items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3 text-slate-500">{dateTime(item.createdAt)}</td>
                    <td className="px-4 py-3 font-mono text-xs">{item.paymentId}</td>
                    <td className="px-4 py-3 font-semibold">{money(item.amount)}</td>
                    <td className="max-w-sm px-4 py-3">{item.reason}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-bold ${statusTone(item.status)}`}
                      >
                        {refundStatusLabel[item.status] ?? item.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-500">{dateTime(item.succeededAt)}</td>
                  </tr>
                ))
              )}
            </TableShell>
          )}
          {refunds.data && <Pagination page={page} total={refunds.data.total} onChange={setPage} />}
        </>
      )}

      {tab === 'ledger' && (
        <>
          <div className="flex flex-wrap gap-2">
            <Select
              label="Trạng thái sổ cái"
              value={ledgerStatus}
              onChange={(value) => {
                setLedgerStatus(value);
                resetPage();
              }}
              options={[
                { value: '', label: 'Tất cả trạng thái' },
                ...Object.entries(ledgerStatusLabel).map(([value, label]) => ({ value, label })),
              ]}
            />
            <Select
              label="Loại bút toán"
              value={ledgerKind}
              onChange={(value) => {
                setLedgerKind(value);
                resetPage();
              }}
              options={[
                { value: '', label: 'Tất cả loại bút toán' },
                ...Object.entries(ledgerKindLabel).map(([value, label]) => ({ value, label })),
              ]}
            />
            <input
              aria-label="Lọc theo mã kỹ thuật viên"
              value={ledgerTechnician}
              onChange={(e) => {
                setLedgerTechnician(e.target.value);
                resetPage();
              }}
              placeholder="Mã KTV (UUID)"
              className="h-10 w-56 rounded-lg border border-slate-200 bg-white px-3 text-sm"
            />
          </div>
          {ledger.error ? (
            <p role="alert" className="text-sm text-rose-600">
              Không tải được sổ cái.
            </p>
          ) : (
            <TableShell
              headers={['Tạo lúc', 'Kỹ thuật viên', 'Loại', 'Số tiền', 'Trạng thái', 'Nguồn']}
            >
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center">
                    <Loader2 className="mx-auto animate-spin text-slate-400" />
                  </td>
                </tr>
              ) : (
                ledger.data?.items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3 text-slate-500">{dateTime(item.createdAt)}</td>
                    <td className="px-4 py-3">
                      <span className="block font-semibold">
                        {item.technicianName ?? 'Không rõ'}
                      </span>
                      <span className="text-xs text-slate-500">
                        {item.technicianCode ?? item.technicianId}
                      </span>
                    </td>
                    <td className="px-4 py-3">{ledgerKindLabel[item.kind] ?? item.kind}</td>
                    <td
                      className={`px-4 py-3 font-semibold ${
                        item.amount < 0 ? 'text-rose-600' : 'text-emerald-700'
                      }`}
                    >
                      {money(item.amount)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-bold ${statusTone(item.status)}`}
                      >
                        {ledgerStatusLabel[item.status] ?? item.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{item.sourceKey}</td>
                  </tr>
                ))
              )}
            </TableShell>
          )}
          {ledger.data && <Pagination page={page} total={ledger.data.total} onChange={setPage} />}
        </>
      )}

      {tab === 'payouts' && (
        <div className="space-y-5">
          {payouts.error ? (
            <p role="alert" className="text-sm text-rose-600">
              Không tải được đợt chi trả.
            </p>
          ) : loading || !payouts.data ? (
            <Loader2 className="animate-spin text-slate-400" />
          ) : (
            <>
              <section className="rounded-2xl border border-slate-200 bg-white p-5">
                <h2 className="text-lg font-bold">Đợt tuần {payouts.data.weekStart}</h2>
                <p className="text-sm text-slate-500">
                  Chỉ chi số dư khả dụng dương. Khoản đang chờ hoặc đang giữ không xuất hiện ở đây.
                </p>
                <div className="mt-4 divide-y divide-slate-100">
                  {payouts.data.eligible.length === 0 ? (
                    <p className="py-4 text-sm text-slate-500">Không còn kỹ thuật viên cần chi.</p>
                  ) : (
                    payouts.data.eligible.map((item) => (
                      <div
                        key={item.technicianId}
                        className="flex flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <div>
                          <p className="font-semibold">
                            {item.technicianName ?? item.technicianId}
                          </p>
                          <p className="text-xs text-slate-500">
                            {item.technicianCode ?? item.technicianId}
                          </p>
                        </div>
                        <p className="font-bold text-emerald-700">{money(item.amount)}</p>
                        <button
                          type="button"
                          disabled={transfer.isPending}
                          onClick={() =>
                            transfer.mutate({
                              technicianId: item.technicianId,
                              weekStart: payouts.data.weekStart,
                              balanceRevision: item.balanceRevision,
                            })
                          }
                          className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          Đánh dấu đã chuyển
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5">
                <h2 className="text-lg font-bold">Đã chuyển trong tuần</h2>
                <div className="mt-4 divide-y divide-slate-100">
                  {payouts.data.transferred.length === 0 ? (
                    <p className="py-4 text-sm text-slate-500">Chưa có khoản nào được đánh dấu.</p>
                  ) : (
                    payouts.data.transferred.map((item) => (
                      <div
                        key={item.entryId}
                        className="flex flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <div>
                          <p className="font-semibold">
                            {item.technicianName ?? item.technicianId}
                          </p>
                          <p className="text-xs text-slate-500">
                            {item.technicianCode ?? item.technicianId} ·{' '}
                            {dateTime(item.transferredAt)}
                          </p>
                        </div>
                        <p className="font-bold">{money(item.amount)}</p>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {refundTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-bold">Hoàn tiền giao dịch {refundTarget.txnRef}</h2>
            <p className="mt-1 text-sm text-slate-600">
              Tối đa {money(refundTarget.amount)}. Khoản hoàn được ghi nhận, có lý do và audit.
            </p>
            <label className="mt-4 block text-sm font-semibold">
              Số tiền hoàn (VND)
              <input
                type="number"
                min={1}
                max={refundTarget.amount}
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-sm font-normal"
              />
            </label>
            <label className="mt-3 block text-sm font-semibold">
              Lý do (bắt buộc, ghi audit)
              <textarea
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                rows={3}
                className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-sm font-normal"
              />
            </label>
            {refund.error && (
              <p className="mt-2 text-sm font-semibold text-rose-600">
                {refund.error instanceof ApiError ? refund.error.message : 'Có lỗi xảy ra'}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={
                  !Number.isInteger(Number(refundAmount)) ||
                  Number(refundAmount) <= 0 ||
                  Number(refundAmount) > refundTarget.amount ||
                  refundReason.trim().length < 3 ||
                  refund.isPending
                }
                onClick={() =>
                  refund.mutate({
                    bookingId: refundTarget.bookingId,
                    amount: Number(refundAmount),
                    reason: refundReason,
                  })
                }
                className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                Xác nhận hoàn tiền
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
