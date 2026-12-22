import type { AdminAuditLogItem, AdminAuditLogPage } from '@homecare/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Loader2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { ApiError, api } from '../../lib/api-client';

const PAGE_SIZE = 20;
const dateTime = (value: string) => new Date(value).toLocaleString('vi-VN');

const roleLabel: Record<string, string> = {
  ADMIN: 'Quản trị',
  CUSTOMER: 'Khách hàng',
  TECHNICIAN: 'Kỹ thuật viên',
};

export function AdminAuditLogsPage() {
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AdminAuditLogItem | null>(null);

  const resetPage = () => setPage(1);

  const logs = useQuery({
    queryKey: ['admin', 'audit-logs', { action, entityType, entityId, from, to, page }],
    queryFn: () =>
      api<AdminAuditLogPage>('/admin/audit-logs', {
        query: {
          action: action || undefined,
          entityType: entityType || undefined,
          entityId: entityId.trim() || undefined,
          from: from ? new Date(from).toISOString() : undefined,
          to: to ? new Date(to).toISOString() : undefined,
          page,
          pageSize: PAGE_SIZE,
        },
      }),
    placeholderData: keepPreviousData,
  });

  const totalPages = logs.data ? Math.max(1, Math.ceil(logs.data.total / PAGE_SIZE)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Nhật ký kiểm toán</h1>
          <p className="text-sm text-slate-500">
            Xem ai đã làm gì, khi nào, kèm lý do (ví dụ lý do khóa tài khoản).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void logs.refetch()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50"
        >
          <RefreshCw size={16} /> Làm mới
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-slate-600">
          Hành động
          <select
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              resetPage();
            }}
            className="mt-1 block h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal"
          >
            <option value="">Tất cả hành động</option>
            {logs.data?.facets.actions.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Loại đối tượng
          <select
            value={entityType}
            onChange={(e) => {
              setEntityType(e.target.value);
              resetPage();
            }}
            className="mt-1 block h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal"
          >
            <option value="">Tất cả đối tượng</option>
            {logs.data?.facets.entityTypes.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Mã đối tượng
          <input
            value={entityId}
            onChange={(e) => {
              setEntityId(e.target.value);
              resetPage();
            }}
            placeholder="UUID hoặc mã"
            className="mt-1 block h-10 w-56 rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal"
          />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Từ lúc
          <input
            type="datetime-local"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              resetPage();
            }}
            className="mt-1 block h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal"
          />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Đến lúc
          <input
            type="datetime-local"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              resetPage();
            }}
            className="mt-1 block h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal"
          />
        </label>
      </div>

      {logs.error ? (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {logs.error instanceof ApiError ? logs.error.message : 'Không tải được nhật ký kiểm toán'}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Thời gian</th>
                <th className="px-4 py-3">Người thực hiện</th>
                <th className="px-4 py-3">Hành động</th>
                <th className="px-4 py-3">Đối tượng</th>
                <th className="px-4 py-3">Lý do / chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.isLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center">
                    <Loader2 className="mx-auto animate-spin text-slate-400" />
                  </td>
                </tr>
              )}
              {logs.data?.items.map((item) => (
                <tr
                  key={item.id}
                  onClick={() => setSelected(item)}
                  className="cursor-pointer hover:bg-slate-50"
                >
                  <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                    {dateTime(item.createdAt)}
                  </td>
                  <td className="px-4 py-3">
                    <span className="block font-semibold">{item.actorName ?? 'Hệ thống'}</span>
                    <span className="text-xs text-slate-500">
                      {item.actorRole ? (roleLabel[item.actorRole] ?? item.actorRole) : '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">{item.action}</td>
                  <td className="px-4 py-3">
                    <span className="block">{item.entityType}</span>
                    <span className="font-mono text-xs text-slate-500">{item.entityId ?? '—'}</span>
                  </td>
                  <td className="max-w-md truncate px-4 py-3 font-mono text-xs text-slate-600">
                    {item.metadata ? JSON.stringify(item.metadata) : '—'}
                  </td>
                </tr>
              ))}
              {!logs.isLoading && logs.data?.items.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    Không có bản ghi phù hợp.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center justify-between text-sm text-slate-600">
        <span>Tổng: {logs.data?.total ?? 0}</span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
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
            onClick={() => setPage(page + 1)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 disabled:opacity-40"
          >
            Sau
          </button>
        </div>
      </div>

      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-bold">{selected.action}</h2>
            <p className="mt-1 text-sm text-slate-500">
              {dateTime(selected.createdAt)} · {selected.actorName ?? 'Hệ thống'} (
              {selected.actorRole ? (roleLabel[selected.actorRole] ?? selected.actorRole) : '—'})
            </p>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex gap-2">
                <dt className="w-28 font-semibold text-slate-600">Đối tượng</dt>
                <dd>
                  {selected.entityType} · {selected.entityId ?? '—'}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-28 font-semibold text-slate-600">IP</dt>
                <dd>{selected.ip ?? '—'}</dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-600">Chi tiết</dt>
                <dd className="mt-1 max-h-64 overflow-auto rounded-lg bg-slate-50 p-3 font-mono text-xs">
                  <pre className="whitespace-pre-wrap break-all">
                    {selected.metadata ? JSON.stringify(selected.metadata, null, 2) : '—'}
                  </pre>
                </dd>
              </div>
            </dl>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
