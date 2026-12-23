/**
 * HC-78: danh sách và ảnh chi tiết từ /admin/disputes.
 * Gửi quyết định qua /review, /resolve hoặc /reject rồi đồng bộ cả hai khung.
 */
import {
  type Dispute,
  type DisputeDetail,
  type DisputeKind,
  type DisputeStatus,
  type ResolveDisputeInput,
} from '@homecare/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, apiFetch, ApiError } from '../../../lib/api-client';
import { actionsFor, errorMessage, resolution } from './support';
import { date, Failure, field, Modal, primary, Queue, secondary } from './ui';

const path = '/admin/disputes';
const labels: Record<DisputeStatus, string> = {
  OPEN: 'Đang chờ',
  REVIEWING: 'Đang xem xét',
  RESOLVED: 'Đã giải quyết',
  REJECTED: 'Bị từ chối',
};
const kinds: Record<DisputeKind, string> = {
  SERVICE_QUALITY: 'Chất lượng dịch vụ',
  DAMAGE: 'Thiệt hại',
  WARRANTY_REDO: 'Bảo hành, làm lại',
  CASH_MISMATCH: 'Chênh lệch tiền mặt',
  OTHER: 'Khác',
};
const outcomes = { REFUND: 'Hoàn tiền', REDO: 'Làm lại', NO_ACTION: 'Không xử lý' };
type Decision =
  | { action: 'review' }
  | { action: 'reject'; body: { note: string } }
  | { action: 'resolve'; body: ResolveDisputeInput; key: string };

export function Disputes() {
  return (
    <Queue<Dispute>
      path={path}
      labels={labels}
      initial="OPEN"
      summary={(d) => (
        <>
          <p className="font-semibold">{kinds[d.kind]}</p>
          <p className="line-clamp-2 break-words text-slate-600">{d.description}</p>
          <p className="text-xs text-slate-500">
            {date(d.createdAt)} · Lịch #{d.bookingId.slice(0, 8)}
          </p>
        </>
      )}
      detail={(id) => <Detail id={id} />}
    />
  );
}

function Detail({ id }: { id: string }) {
  const client = useQueryClient();
  const url = path + '/' + id;
  const detail = useQuery({
    queryKey: ['dispute', id],
    queryFn: () => api<DisputeDetail>(url),
    staleTime: 0,
  });
  const [photo, setPhoto] = useState<string>();
  const [dialog, setDialog] = useState<{ mode: 'resolve'; key: string } | { mode: 'reject' }>();
  // Khóa ngay trong lần bấm đầu: React vẽ lại chậm hơn cú bấm đúp, lượt thứ hai sẽ bị server từ chối và
  // hiện báo lỗi dù quyết định đã được ghi.
  const sending = useRef(false);
  const mutation = useMutation({
    mutationFn: (decision: Decision) =>
      api<Dispute>(url + '/' + decision.action, {
        method: 'POST',
        body: decision.action === 'review' ? undefined : decision.body,
        headers: decision.action === 'resolve' ? { 'Idempotency-Key': decision.key } : undefined,
      }),
    onSuccess: (updated) => {
      client.setQueryData<DisputeDetail>(['dispute', id], (old) => old && { ...old, ...updated });
      setDialog(undefined);
    },
    // Sau lỗi mạng hoặc xung đột, server có thể đã ghi nhận khoản hoàn.
    onSettled: () => {
      sending.current = false;
      return Promise.all([
        client.invalidateQueries({ queryKey: ['dispute', id] }),
        client.invalidateQueries({ queryKey: [path] }),
      ]);
    },
  });
  const send = (decision: Decision) => {
    if (sending.current) return;
    sending.current = true;
    mutation.mutate(decision);
  };
  const d = detail.data;
  if (!d)
    return detail.isPending ? (
      <p>Đang tải khiếu nại…</p>
    ) : (
      <Failure error={detail.error} retry={() => detail.refetch()} />
    );
  const actions = actionsFor(d);
  const conflict =
    mutation.error instanceof ApiError && mutation.error.code === 'DISPUTE_REFUND_IN_PROGRESS';
  const busy = mutation.isPending;
  const blocked = busy || (conflict && !actions.locked && detail.isError);
  const open = (mode: 'resolve' | 'reject') => {
    mutation.reset();
    // Tạo Idempotency-Key đúng một lần khi mở. Gửi lại sau lỗi mạng dùng cùng khóa để tránh hoàn hai lần.
    setDialog(mode === 'resolve' ? { mode, key: crypto.randomUUID() } : { mode });
  };
  return (
    <div className="space-y-4">
      <header className="space-y-1 pr-8">
        <p className="font-semibold text-sky-700">{labels[d.status]}</p>
        <h2 className="text-lg font-bold">{kinds[d.kind]}</h2>
        <p className="break-all text-slate-600">Mã lịch {d.bookingId}</p>
        <p className="text-slate-500">Mở lúc {date(d.createdAt)}</p>
      </header>
      <p className="whitespace-pre-wrap break-words border-t pt-4">{d.description}</p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {d.photos.map((photoId, i) => (
          <button key={photoId} onClick={() => setPhoto(photoId)}>
            <Photo
              className="aspect-square w-full rounded-lg border object-cover"
              alt={`Ảnh khiếu nại ${i + 1}`}
              path={`${url}/photos/${photoId}`}
            />
          </button>
        ))}
      </div>
      {photo && (
        <Modal title="Ảnh khiếu nại" close={() => setPhoto(undefined)}>
          <Photo
            className="max-h-[72vh] w-full object-contain"
            alt="Ảnh chi tiết khiếu nại"
            path={`${url}/photos/${photo}`}
          />
        </Modal>
      )}
      {d.outcome && (
        <div className="space-y-1 rounded-lg bg-slate-50 p-4">
          <strong>
            {d.outcome === 'REJECTED' ? 'Từ chối' : outcomes[d.outcome]}{' '}
            {d.refundAmount && d.refundAmount.toLocaleString('vi-VN') + ' VND'}
          </strong>
          {d.resolutionNote && (
            <p className="whitespace-pre-wrap break-words">{d.resolutionNote}</p>
          )}
          {d.resolvedAt && <p>{date(d.resolvedAt)}</p>}
          {actions.locked && <p>{errorMessage('DISPUTE_REFUND_IN_PROGRESS')}</p>}
        </div>
      )}
      <Failure error={detail.error} retry={() => detail.refetch()} />
      {!dialog && !(conflict && actions.locked) && <Failure error={mutation.error} />}
      <div className="flex flex-wrap gap-2">
        {actions.review && (
          <button className={primary} disabled={blocked} onClick={() => send({ action: 'review' })}>
            Nhận xử lý
          </button>
        )}
        {actions.resolve && (
          <button className={primary} disabled={blocked} onClick={() => open('resolve')}>
            Giải quyết
          </button>
        )}
        {actions.reject && (
          <button
            className={secondary + ' text-rose-700'}
            disabled={blocked}
            onClick={() => open('reject')}
          >
            Từ chối
          </button>
        )}
      </div>
      {dialog && (
        <Modal
          title={dialog.mode === 'resolve' ? 'Giải quyết khiếu nại' : 'Từ chối khiếu nại'}
          busy={busy}
          close={() => setDialog(undefined)}
        >
          <DecisionForm
            resolutionKey={dialog.mode === 'resolve' ? dialog.key : undefined}
            lockedAmount={actions.locked ? d.refundAmount : null}
            redoAllowed={d.redoAllowed !== false}
            disabled={blocked || !actions[dialog.mode]}
            submit={send}
            onEdit={mutation.reset}
          />
          <Failure error={mutation.error} />
        </Modal>
      )}
    </div>
  );
}

// HC-115: route ảnh cần Bearer token nên không gắn thẳng vào `src`; tải blob rồi cấp object URL.
function Photo({ path, alt, className }: { path: string; alt: string; className: string }) {
  const img = useRef<HTMLImageElement>(null);
  const { data, isError } = useQuery({
    queryKey: ['dispute-photo', path],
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

function DecisionForm({
  resolutionKey,
  lockedAmount,
  redoAllowed,
  disabled,
  submit,
  onEdit,
}: {
  resolutionKey?: string;
  lockedAmount: number | null;
  // Lịch kiểm định đồ cũ không có làm lại miễn phí (docs/specs/resale.md mục 6.1).
  redoAllowed: boolean;
  disabled: boolean;
  submit: (d: Decision) => void;
  // Gọi khi admin đổi phương án hoặc số tiền: lỗi của lần gửi trước (ví dụ "Không thể hoàn tiền")
  // không còn đúng với lựa chọn mới nên phải xóa, tránh admin tưởng lựa chọn mới cũng bị từ chối.
  onEdit: () => void;
}) {
  const reject = resolutionKey === undefined;
  const [choice, setChoice] = useState<ResolveDisputeInput['outcome']>('REFUND');
  const [input, setInput] = useState('');
  const [note, setNote] = useState('');
  const locked = lockedAmount !== null;
  const outcome = locked ? 'REFUND' : choice;
  const amount = locked ? String(lockedAmount) : input;
  const parsed = resolution(outcome, amount, note);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (disabled || !note.trim()) return;
        if (reject) submit({ action: 'reject', body: { note: note.trim() } });
        else if (parsed.success)
          submit({ action: 'resolve', body: parsed.data, key: resolutionKey });
      }}
    >
      <fieldset className="space-y-4" disabled={disabled}>
        {!reject && (
          <>
            <label className="block">
              Phương án
              <select
                className={field}
                value={outcome}
                disabled={locked}
                onChange={(e) => {
                  setChoice(e.target.value as typeof choice);
                  onEdit();
                }}
              >
                {Object.entries(outcomes)
                  .filter(([value]) => redoAllowed || value !== 'REDO')
                  .map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
            {outcome === 'REFUND' && (
              <label className="block">
                Số tiền đề xuất (VND)
                <input
                  className={field}
                  required
                  inputMode="numeric"
                  pattern="[0-9]+"
                  readOnly={locked}
                  value={amount}
                  onChange={(e) => {
                    setInput(e.target.value);
                    onEdit();
                  }}
                />
                <span className="text-xs text-slate-600">
                  Nhập số nguyên dương tối đa 2.147.483.647 VND. Tổng hoàn không được vượt số tiền
                  đã trả.
                </span>
              </label>
            )}
          </>
        )}
        <label className="block">
          {reject ? 'Lý do từ chối' : 'Ghi chú'} (bắt buộc)
          <textarea
            className={field}
            required
            maxLength={500}
            rows={4}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <button className={primary} disabled={reject ? !note.trim() : !parsed.success}>
          {reject ? 'Xác nhận từ chối' : 'Xác nhận giải quyết'}
        </button>
      </fieldset>
    </form>
  );
}
