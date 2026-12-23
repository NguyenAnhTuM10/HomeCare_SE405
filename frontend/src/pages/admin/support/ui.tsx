/**
 * HC-78: hàng đợi phân trang, ảnh và phản hồi lỗi cho /support/tickets, /admin/disputes và /admin/resale.
 * Giữ chi tiết đang đọc khi bản ghi rời bộ lọc sau thao tác.
 */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Inbox, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, apiFetch, ApiError } from '../../../lib/api-client';
import { errorMessage } from './support';

export const primary =
  'rounded-lg bg-sky-700 px-4 py-2 font-semibold text-white hover:bg-sky-800 disabled:opacity-50';
export const secondary =
  'rounded-lg border border-slate-200 px-3 py-2 font-semibold hover:bg-slate-50 disabled:opacity-50';
export const field =
  'w-full rounded-lg border border-slate-300 bg-white p-2 focus:ring-2 focus:ring-sky-500';
export function date(value: string) {
  return new Date(value).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
}
export function Failure({ error, retry }: { error: unknown; retry?: () => void }) {
  if (!error) return null;
  return (
    <div role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">
      {errorMessage(error instanceof ApiError ? error.code : undefined)}
      {retry && (
        <button className="ml-2 font-semibold underline" onClick={retry}>
          Thử lại
        </button>
      )}
    </div>
  );
}

/**
 * Hộp thoại dùng chung cho cả tab Ticket và Khiếu nại (thẻ <dialog> gốc của trình duyệt).
 * Dùng thay cho window.confirm() để giao diện thống nhất và đóng được bằng phím Esc.
 * Khi đang gửi (busy) thì không cho đóng, tránh admin rời hộp thoại giữa chừng một thao tác.
 */
export function Modal({
  title,
  close,
  busy,
  children,
}: {
  title: string;
  close: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="m-auto w-full max-w-xl space-y-4 rounded-2xl p-5 text-sm backdrop:bg-slate-950/60"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">{title}</h2>
        <button disabled={busy} className={secondary} onClick={close}>
          Đóng
        </button>
      </div>
      {children}
    </dialog>
  );
}

// HC-115: route ảnh cần Bearer token nên không gắn thẳng vào `src`; tải blob rồi cấp object URL.
export function Photo({ path, alt, className }: { path: string; alt: string; className: string }) {
  const img = useRef<HTMLImageElement>(null);
  const { data, isError } = useQuery({
    queryKey: ['photo', path],
    queryFn: async () => {
      const res = await apiFetch(path);
      if (!res.ok) throw new ApiError(res.status, 'INTERNAL', 'Không tải được ảnh');
      return res.blob();
    },
    staleTime: Infinity,
  });
  useEffect(() => {
    if (!data || !img.current) return;
    const src = URL.createObjectURL(data);
    img.current.src = src;
    return () => URL.revokeObjectURL(src);
  }, [data]);
  if (isError) return <span className="text-sm text-rose-700">Không tải được ảnh</span>;
  return <img ref={img} className={className} alt={alt} />;
}

export function Queue<T extends { id: string }>({
  path,
  labels,
  initial,
  noun,
  prompt,
  summary,
  detail,
}: {
  path: string;
  // Khóa `ALL` nghĩa là không lọc: không gửi `status` lên server.
  labels: Record<string, string>;
  initial: string;
  // "Không có {noun} ở trạng thái này" và "Chọn một {prompt}".
  noun: string;
  prompt: string;
  summary: (item: T) => ReactNode;
  detail: (id: string) => ReactNode;
}) {
  const [status, setStatus] = useState(initial);
  const [selected, select] = useState<string>();
  const tickets = path === '/support/tickets';
  const list = useInfiniteQuery({
    queryKey: [path, status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api<{ items: T[]; nextCursor: string | null }>(path, {
        query: {
          status: status === 'ALL' ? undefined : status,
          limit: 20,
          [tickets ? 'before' : 'cursor']: pageParam,
        },
      }),
    getNextPageParam: (page) => page.nextCursor,
    // Phòng socket chỉ phát sự kiện của từng ticket, hàng đợi vẫn cần tải định kỳ.
    refetchInterval: tickets ? 5000 : false,
  });
  const items = list.data?.pages.flatMap((page) => page.items);
  return (
    <div className="grid items-start gap-4 text-sm lg:grid-cols-[minmax(18rem,1fr)_2fr]">
      <section className="min-w-0 overflow-hidden rounded-2xl border bg-white">
        <div className="p-3">
          <select
            aria-label="Lọc theo trạng thái"
            className={field}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              select(undefined);
            }}
          >
            {Object.entries(labels).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="max-h-[35vh] divide-y overflow-auto border-t lg:max-h-[60vh]">
          {list.isPending && <p className="p-4">Đang tải danh sách…</p>}
          {items?.length === 0 && (
            <p className="p-5 text-slate-500">Không có {noun} ở trạng thái này.</p>
          )}
          {items?.map((item) => (
            <button
              key={item.id}
              aria-pressed={selected === item.id}
              className={`block w-full space-y-1 border-l-4 p-4 text-left ${selected === item.id ? 'border-l-sky-600 bg-sky-50' : 'border-l-transparent hover:bg-slate-50'}`}
              onClick={() => select(item.id)}
            >
              {summary(item)}
            </button>
          ))}
          <Failure error={list.error} retry={() => list.refetch()} />
          {list.hasNextPage && (
            <button
              className="w-full p-3 font-semibold text-sky-700"
              disabled={list.isFetching}
              onClick={() => list.fetchNextPage()}
            >
              Tải thêm
            </button>
          )}
        </div>
      </section>
      <section className="min-w-0 rounded-2xl border bg-white p-4 sm:p-6">
        {selected ? (
          <div key={selected} className="relative">
            <button
              className="absolute right-0 top-0 rounded p-1 hover:bg-slate-100"
              aria-label="Đóng chi tiết"
              onClick={() => select(undefined)}
            >
              <X size={18} />
            </button>
            {detail(selected)}
          </div>
        ) : (
          <div className="py-16 text-center text-slate-500">
            <Inbox className="mx-auto mb-3" size={32} />
            Chọn một {prompt}
          </div>
        )}
      </section>
    </div>
  );
}
