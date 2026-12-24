/** Duyệt hồ sơ mở shop, treo và mở lại gian hàng (docs/specs/market.md mục 3). */
import {
  HOME_CATEGORY_LABELS,
  type AdminShopPage,
  type AdminShopRow,
  type AdminShopsQuery,
} from '@homecare/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, api } from '../../../lib/api-client';
import { date, Failure, field, Modal, primary, secondary } from '../support/ui';

const queryKey = ['admin', 'shops'];
const pageSize = 20;
const statusLabels: Record<AdminShopRow['status'], string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Đã từ chối',
  ACTIVE: 'Đang hoạt động',
  SUSPENDED: 'Đang bị treo',
};
const filters: { label: string; view: AdminShopsQuery['view']; status: AdminShopRow['status'] }[] =
  [
    { label: 'Hồ sơ chờ duyệt', view: 'APPLICATIONS', status: 'PENDING' },
    { label: 'Hồ sơ đã từ chối', view: 'APPLICATIONS', status: 'REJECTED' },
    { label: 'Shop đang hoạt động', view: 'SHOPS', status: 'ACTIVE' },
    { label: 'Shop đang bị treo', view: 'SHOPS', status: 'SUSPENDED' },
  ];

export function ShopsTab() {
  const [filter, setFilter] = useState(0);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AdminShopRow>();
  const { view, status } = filters[filter]!;
  const shops = useQuery({
    queryKey: [...queryKey, view, status, page],
    queryFn: () => api<AdminShopPage>('/admin/shops', { query: { view, status, page, pageSize } }),
  });
  const total = shops.data?.total ?? 0;
  return (
    <section className="space-y-4 text-sm">
      <select
        aria-label="Lọc gian hàng"
        className={`${field} max-w-xs`}
        value={filter}
        onChange={(event) => {
          setFilter(Number(event.target.value));
          setPage(1);
        }}
      >
        {filters.map((item, index) => (
          <option key={item.label} value={index}>
            {item.label}
          </option>
        ))}
      </select>
      <div className="rounded-2xl border bg-white">
        {shops.isPending && <p className="p-4">Đang tải…</p>}
        {shops.isError && (
          <div className="p-4">
            <Failure error={shops.error} retry={() => void shops.refetch()} />
          </div>
        )}
        {shops.data?.items.length === 0 && (
          <p className="p-5 text-slate-600">Chưa có gian hàng nào ở mục này.</p>
        )}
        <ul className="divide-y">
          {shops.data?.items.map((row) => (
            <li
              key={row.shopId ?? row.applicationId}
              className="flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <div className="min-w-0">
                <b>{row.name}</b>
                <p className="text-slate-600">
                  {row.ownerName} · {statusLabels[row.status]} · {date(row.createdAt)}
                  {row.shopId && ` · ${row.productCount} sản phẩm`}
                </p>
              </div>
              <button className={secondary} onClick={() => setSelected(row)}>
                Xem chi tiết
              </button>
            </li>
          ))}
        </ul>
      </div>
      {total > pageSize && (
        <div className="flex items-center gap-2">
          <button className={secondary} disabled={page === 1} onClick={() => setPage(page - 1)}>
            Trang trước
          </button>
          <span>
            Trang {page} / {Math.ceil(total / pageSize)}
          </span>
          <button
            className={secondary}
            disabled={page * pageSize >= total}
            onClick={() => setPage(page + 1)}
          >
            Trang sau
          </button>
        </div>
      )}
      {selected && <ShopDialog row={selected} close={() => setSelected(undefined)} />}
    </section>
  );
}

function ShopDialog({ row, close }: { row: AdminShopRow; close: () => void }) {
  const cache = useQueryClient();
  const [reason, setReason] = useState('');
  const decide = useMutation({
    mutationFn: (approve: boolean) => {
      if (row.shopId && row.status !== 'PENDING')
        return api(`/admin/shops/${row.shopId}/suspend`, {
          method: 'POST',
          body: { suspended: !approve, reason: reason.trim() },
        });
      return api(`/admin/shops/applications/${row.applicationId}/decision`, {
        method: 'POST',
        body: approve ? { approve } : { approve, reason: reason.trim() },
      });
    },
    networkMode: 'always',
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey });
      close();
    },
  });
  const pending = row.status === 'PENDING';
  const reasonOk = reason.trim().length >= 5;
  return (
    <Modal title={row.name} close={close} busy={decide.isPending}>
      <dl className="grid gap-3 sm:grid-cols-2">
        {[
          ['Chủ shop', row.ownerName],
          ['Trạng thái', statusLabels[row.status]],
          ['Lấy hàng tại', row.pickupText],
          ['Ngành hàng', row.categories.map((c) => HOME_CATEGORY_LABELS[c]).join(', ')],
          ['Giới thiệu', row.description],
          ...(row.reason ? [['Lý do', row.reason]] : []),
        ].map(([label, value]) => (
          <div key={label} className="min-w-0 [overflow-wrap:anywhere]">
            <dt className="font-semibold">{label}</dt>
            <dd className="text-slate-700">{value}</dd>
          </div>
        ))}
      </dl>
      {row.status !== 'REJECTED' && (
        <>
          <label className="block font-semibold">
            {pending ? 'Lý do (bắt buộc khi từ chối)' : 'Lý do (ít nhất 5 ký tự)'}
            <textarea
              className={`${field} mt-1 font-normal`}
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          {decide.isError && (
            <p role="alert" className="text-rose-700">
              {decide.error instanceof ApiError
                ? decide.error.message
                : 'Chưa gửi được. Kiểm tra mạng rồi thử lại.'}
            </p>
          )}
          <div className="flex justify-end gap-2">
            {row.status !== 'SUSPENDED' && (
              <button
                className={secondary}
                disabled={!reasonOk || decide.isPending}
                onClick={() => decide.mutate(false)}
              >
                {pending ? 'Từ chối' : 'Treo shop'}
              </button>
            )}
            {(pending || row.status === 'SUSPENDED') && (
              <button
                className={primary}
                disabled={decide.isPending || (!pending && !reasonOk)}
                onClick={() => decide.mutate(true)}
              >
                {pending ? 'Duyệt mở shop' : 'Mở lại shop'}
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
