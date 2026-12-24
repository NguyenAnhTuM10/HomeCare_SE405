/** Tab quản trị hồ sơ KTV, lọc và cập nhật dữ liệu theo spec đơn KTV §3. */
import {
  APPLICATION_STATUSES,
  type ApplicationStatus,
  type TechnicianApplication,
  type TechnicianApplicationPage,
} from '@homecare/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../lib/api-client';
import { ApplicationDetails, STATUS_LABELS } from './ApplicationDetails';

const applicationKey = ['admin', 'technician-applications'];
const accountKey = ['admin', 'technicians'];
const pageSize = 20;
const secondary =
  'min-h-12 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50';

export function ApplicationsTab() {
  const cache = useQueryClient();
  const [status, setStatus] = useState<ApplicationStatus>('PENDING');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<TechnicianApplication>();
  const [notice, setNotice] = useState('');
  const applications = useQuery({
    queryKey: [...applicationKey, status, page],
    queryFn: () =>
      api<TechnicianApplicationPage>('/admin/technician-applications', {
        query: { status, page, pageSize },
      }),
  });
  const items = applications.data?.items ?? [];
  const total = applications.data?.total ?? 0;

  function onDecided(result: TechnicianApplication) {
    setSelected(undefined);
    setNotice(
      result.status === 'APPROVED'
        ? `Đã duyệt đơn. Mã kỹ thuật viên: ${result.technicianCode}.`
        : 'Đã từ chối đơn.',
    );
    if (items.length === 1 && page > 1) setPage(page - 1);
    void cache.invalidateQueries({ queryKey: applicationKey });
    void cache.invalidateQueries({ queryKey: accountKey });
  }

  function onStale() {
    setSelected(undefined);
    setNotice('Đơn này vừa được người khác xử lý. Danh sách đã cập nhật.');
    void cache.invalidateQueries({ queryKey: applicationKey });
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Đơn đăng ký kỹ thuật viên</h1>
        <label className="flex items-center gap-2 text-sm font-semibold">
          Trạng thái
          <select
            value={status}
            className={secondary}
            onChange={(event) => {
              setStatus(event.target.value as ApplicationStatus);
              setPage(1);
            }}
          >
            {APPLICATION_STATUSES.map((value) => (
              <option key={value} value={value}>
                {STATUS_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800"
        >
          {notice}
        </p>
      )}
      <div className="rounded-2xl border border-slate-200 bg-white">
        {applications.isPending ? (
          <p role="status" className="flex items-center gap-2 p-4 text-sm text-slate-600">
            <Loader2 size={16} className="animate-spin" />
            Đang tải đơn…
          </p>
        ) : applications.isError ? (
          <div className="space-y-3 p-4">
            <p role="alert" className="text-sm text-rose-700">
              Chưa tải được danh sách đơn.
            </p>
            <button className={secondary} onClick={() => void applications.refetch()}>
              Thử lại
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="space-y-3 p-4">
            <p className="text-sm text-slate-600">Trang này chưa có đơn ở trạng thái đã chọn.</p>
            {page > 1 ? (
              <button className={secondary} onClick={() => setPage(page - 1)}>
                Trang trước
              </button>
            ) : (
              <button className={secondary} onClick={() => void applications.refetch()}>
                Tải lại
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                  <p className="font-semibold">{item.fullName}</p>
                  <p className="text-sm text-slate-600">
                    {STATUS_LABELS[item.status]} ·{' '}
                    {new Date(item.createdAt).toLocaleDateString('vi-VN')}
                    {item.technicianCode && ` · ${item.technicianCode}`}
                  </p>
                </div>
                <button
                  className={secondary}
                  onClick={() => setSelected(item)}
                  aria-label={`Xem đơn của ${item.fullName}`}
                >
                  Xem chi tiết
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {total > 0 && (
        <nav
          aria-label="Phân trang đơn đăng ký"
          className="flex flex-wrap items-center gap-2 text-sm text-slate-600"
        >
          {page > 1 && (
            <button className={secondary} onClick={() => setPage(page - 1)}>
              Trang trước
            </button>
          )}
          <span>
            Trang {page} / {Math.max(page, Math.ceil(total / pageSize))} · {total} đơn
          </span>
          {page * pageSize < total && (
            <button className={secondary} onClick={() => setPage(page + 1)}>
              Trang sau
            </button>
          )}
        </nav>
      )}
      {selected && (
        <ApplicationDetails
          application={selected}
          onClose={() => setSelected(undefined)}
          onDecided={onDecided}
          onStale={onStale}
        />
      )}
    </section>
  );
}
