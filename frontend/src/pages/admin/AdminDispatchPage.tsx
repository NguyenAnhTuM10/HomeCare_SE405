import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { RefreshCw, Send } from 'lucide-react';
import type { AdminDispatch } from '@homecare/shared';
import { api } from '../../lib/api-client';

type Job = {
  id: string;
  code: string;
  version: number;
  scheduledStart: string;
  service: { title: string };
  offers: { id: string; technician: { user: { fullName: string } } }[];
};
type Candidate = { id: string; name: string; score: number };
const url = '/admin/dispatch';
const button = 'rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-50';
export function AdminDispatchPage() {
  const [empty, setEmpty] = useState(false);
  const [selected, select] = useState('');
  const [notice, setNotice] = useState('');
  const queue = useQuery({
    queryKey: ['admin', 'dispatch'],
    queryFn: () => api<Job[]>(url),
    refetchInterval: 15000,
  });
  const jobs = queue.data ?? [];
  const waiting = jobs.filter((j) => !j.offers.length);
  const rows = empty ? waiting : jobs;
  const active = rows.find((j) => j.id === selected);
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Điều phối</h1>
        <button
          className={button + ' flex items-center gap-2 bg-white'}
          onClick={() => void queue.refetch()}
        >
          <RefreshCw size={16} />
          Làm mới
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {['Chờ gán · ' + jobs.length, 'Chưa có KTV nhận · ' + waiting.length].map((label, i) => (
          <button
            key={i}
            aria-pressed={empty === Boolean(i)}
            className={button + (empty === Boolean(i) ? ' bg-sky-600 text-white' : ' bg-white')}
            onClick={() => setEmpty(Boolean(i))}
          >
            {label}
          </button>
        ))}
      </div>
      {notice && (
        <p role="status" className="text-emerald-700">
          {notice}
        </p>
      )}
      {queue.isError ? (
        <p role="alert">Không tải được hàng đợi. Vui lòng làm mới.</p>
      ) : queue.isPending ? (
        <p>Đang tải…</p>
      ) : !rows.length ? (
        <p>Không có đơn trong hàng đợi này.</p>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[3fr_2fr]">
          <div className="divide-y overflow-hidden rounded-2xl border bg-white shadow-sm">
            {rows.map((j) => (
              <button
                key={j.id}
                onClick={() => {
                  select(j.id);
                  setNotice('');
                }}
                className={
                  'flex w-full flex-wrap items-center justify-between gap-3 p-5 text-left hover:bg-sky-50 ' +
                  (active === j ? 'bg-sky-50' : '')
                }
              >
                <span>
                  <span className="block text-xs font-semibold text-sky-700">{j.code}</span>
                  <strong>{j.service.title}</strong>
                  <span className="block text-sm text-slate-500">
                    {new Date(j.scheduledStart).toLocaleString('vi-VN', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                </span>
                {j.offers.length ? (
                  <span className="rounded-full bg-sky-100 px-3 py-1 text-xs text-sky-800">
                    Chờ {j.offers[0]?.technician.user.fullName} phản hồi
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-100 px-3 py-1 text-xs text-amber-800">
                    Chưa có KTV nhận
                  </span>
                )}
              </button>
            ))}
          </div>
          <aside className="space-y-4 rounded-2xl border bg-white p-5 shadow-sm">
            {active ? (
              <Assign
                key={[active.id, active.version, active.offers[0]?.id].join('/')}
                job={active}
                done={(message) => {
                  select('');
                  setNotice(message);
                  void queue.refetch();
                }}
                refresh={() => void queue.refetch()}
              />
            ) : (
              <p className="text-slate-500">Chọn một đơn để xem kỹ thuật viên phù hợp.</p>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

function Assign({
  job,
  done,
  refresh,
}: {
  job: Job;
  done: (message: string) => void;
  refresh: () => void;
}) {
  const [id, choose] = useState('');
  const [force, toggle] = useState(false);
  const [reason, setReason] = useState('');
  const candidates = useQuery({
    queryKey: ['admin', 'candidates', job.id, job.version, job.offers[0]?.id ?? null],
    queryFn: () => api<Candidate[]>(url + '/' + job.id + '/candidates'),
  });
  const mutation = useMutation({
    mutationFn: (body: AdminDispatch) => api<void>(url + '/' + job.id, { method: 'PUT', body }),
    onSuccess: (_, body) =>
      done(job.code + (body.mode === 'force' ? ' đã được gán.' : ' đã gửi lời mời ưu tiên.')),
    onError: () => {
      refresh();
      void candidates.refetch();
    },
  });
  const base = { version: job.version, offerId: job.offers[0]?.id ?? null, technicianId: id };
  return (
    <>
      <h2 className="font-bold">Kỹ thuật viên phù hợp · {job.code}</h2>
      {candidates.isPending ? (
        <p>Đang tìm…</p>
      ) : candidates.isError ? (
        <button onClick={() => void candidates.refetch()}>Không tải được danh sách. Thử lại</button>
      ) : !candidates.data.length ? (
        <p>Chưa có ai phù hợp hoặc đơn đã quá hạn điều phối.</p>
      ) : (
        <fieldset disabled={mutation.isPending} className="space-y-4">
          {candidates.data.map((c) => (
            <label key={c.id} className="flex cursor-pointer items-center gap-3 text-sm">
              <input
                type="radio"
                name="technician"
                checked={id === c.id}
                onChange={() => choose(c.id)}
              />
              {c.name}
              <span className="ml-auto text-slate-500">{c.score.toFixed(1)} điểm</span>
            </label>
          ))}
          {job.offers.length > 0 && (
            <p className="text-sm text-amber-800">Thao tác này sẽ thu hồi lời mời hiện tại.</p>
          )}
          <label className="flex items-center gap-2 border-t pt-4 text-sm">
            <input type="checkbox" checked={force} onChange={(e) => toggle(e.target.checked)} />
            Ép gán ngay, không chờ KTV đồng ý
          </label>
          {force && (
            <textarea
              aria-label="Lý do ép gán"
              className="w-full rounded-lg border p-3"
              maxLength={500}
              placeholder="Lý do ép gán (bắt buộc)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
          {mutation.error && (
            <p role="alert" className="text-red-700">
              {mutation.error.message}
            </p>
          )}
          <button
            className={
              button +
              ' flex w-full items-center justify-center gap-2 text-white ' +
              (force ? 'bg-red-600' : 'bg-sky-600')
            }
            disabled={!candidates.data.some((c) => c.id === id) || (force && !reason.trim())}
            onClick={() =>
              mutation.mutate(
                force ? { ...base, mode: 'force', reason } : { ...base, mode: 'offer' },
              )
            }
          >
            <Send size={16} />
            {force ? 'Xác nhận ép gán' : 'Gửi lời mời ưu tiên'}
          </button>
        </fieldset>
      )}
    </>
  );
}
