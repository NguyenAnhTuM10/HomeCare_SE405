/**
 * HC-78: danh sách và ảnh chi tiết từ /admin/disputes.
 * Gửi quyết định xử lý hoặc kết luận tiền mặt rồi đồng bộ cả hai khung.
 */
import {
  decideCashSchema,
  type CashDecision,
  type DecideCashInput,
  type Dispute,
  type DisputeDetail,
  type DisputeKind,
  type DisputeStatus,
  type ResolveDisputeInput,
} from '@homecare/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api, ApiError } from '../../../lib/api-client';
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
const cashOutcomes = { PAID: 'Khách đã trả tiền mặt', UNPAID: 'Khách chưa trả tiền mặt' };
const outcomeLabels = {
  ...outcomes,
  REJECTED: 'Từ chối',
  CASH_PAID: cashOutcomes.PAID,
  CASH_UNPAID: cashOutcomes.UNPAID,
};
type DisputeDialog =
  | { mode: 'resolve'; key: string }
  | { mode: 'reject' }
  | { mode: 'cashDecision'; key: string; decision: CashDecision };
type Decision =
  | { action: 'review' }
  | { action: 'reject'; body: { note: string } }
  | { action: 'resolve'; body: ResolveDisputeInput; key: string }
  | { action: 'cash-decision'; body: DecideCashInput; key: string };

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
  const [dialog, setDialog] = useState<DisputeDialog>();
  // Khóa ngay trong lần bấm đầu: React vẽ lại chậm hơn cú bấm đúp, lượt thứ hai sẽ bị server từ chối và
  // hiện báo lỗi dù quyết định đã được ghi.
  const sending = useRef(false);
  const mutation = useMutation({
    mutationFn: (decision: Decision) =>
      api<Dispute>(url + '/' + decision.action, {
        method: 'POST',
        body: decision.action === 'review' ? undefined : decision.body,
        headers: 'key' in decision ? { 'Idempotency-Key': decision.key } : undefined,
      }),
    onSuccess: (updated, decision) => {
      // Phản hồi chỉ chứa Dispute. Giữ ảnh và cập nhật kết luận để khóa nút ngay khi gửi thành công.
      client.setQueryData<DisputeDetail>(['dispute', id], (old) => {
        if (!old) return old;
        const cash =
          decision.action === 'cash-decision' && old.cash
            ? { ...old.cash, decision: decision.body.decision }
            : old.cash;
        return { ...old, ...updated, cash };
      });
      setDialog(undefined);
    },
    // Tải lại cả hai khung sau xung đột để thấy kết luận do admin khác ghi nhận.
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
  const openCash = (decision: CashDecision) => {
    mutation.reset();
    // Giữ khóa theo hộp thoại để gửi lại cùng quyết định sau lỗi mạng.
    setDialog({ mode: 'cashDecision', decision, key: crypto.randomUUID() });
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
        {d.photos.map(({ key, url }, i) => (
          <button key={key} onClick={() => setPhoto(url)}>
            <img
              className="aspect-square w-full rounded-lg border object-cover"
              alt={`Ảnh khiếu nại ${i + 1}`}
              src={url}
            />
          </button>
        ))}
      </div>
      {photo && (
        <Modal title="Ảnh khiếu nại" close={() => setPhoto(undefined)}>
          <img
            className="max-h-[72vh] w-full object-contain"
            src={photo}
            alt="Ảnh chi tiết khiếu nại"
          />
        </Modal>
      )}
      {d.cash && (
        <section className="space-y-1 rounded-lg bg-amber-50 p-4">
          <h3 className="font-bold">Tiền mặt bị lệch</h3>
          <p>{d.cash.amount.toLocaleString('vi-VN')} VND</p>
          <p>Thợ báo thu lúc {date(d.cash.collectedAt)}</p>
          <p>{d.cash.decision ? cashOutcomes[d.cash.decision] : 'Chờ kết luận tiền mặt'}</p>
          {actions.cashPending && <p>{errorMessage('DISPUTE_CASH_DECISION_REQUIRED')}</p>}
        </section>
      )}
      {d.outcome && (
        <div className="space-y-1 rounded-lg bg-slate-50 p-4">
          <strong>
            {outcomeLabels[d.outcome]}{' '}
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
        {actions.cashDecision && (
          <>
            <button className={primary} disabled={blocked} onClick={() => openCash('PAID')}>
              Khách đã trả
            </button>
            <button className={secondary} disabled={blocked} onClick={() => openCash('UNPAID')}>
              Khách chưa trả
            </button>
          </>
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
      {dialog?.mode === 'cashDecision' && (
        <Modal title={cashOutcomes[dialog.decision]} busy={busy} close={() => setDialog(undefined)}>
          <CashDecisionForm
            decision={dialog.decision}
            disabled={blocked || !actions.cashDecision}
            busy={busy}
            submit={(body) => send({ action: 'cash-decision', body, key: dialog.key })}
          />
          <Failure error={mutation.error} />
        </Modal>
      )}
      {dialog && dialog.mode !== 'cashDecision' && (
        <Modal
          title={dialog.mode === 'resolve' ? 'Giải quyết khiếu nại' : 'Từ chối khiếu nại'}
          busy={busy}
          close={() => setDialog(undefined)}
        >
          <DecisionForm
            resolutionKey={dialog.mode === 'resolve' ? dialog.key : undefined}
            lockedAmount={actions.locked ? d.refundAmount : null}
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

function CashDecisionForm({
  decision,
  disabled,
  busy,
  submit,
}: {
  decision: CashDecision;
  disabled: boolean;
  busy: boolean;
  submit: (body: DecideCashInput) => void;
}) {
  const [note, setNote] = useState('');
  const parsed = decideCashSchema.safeParse({ decision, note });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled && parsed.success) submit(parsed.data);
      }}
    >
      <p>
        {decision === 'PAID'
          ? 'Đơn sẽ hoàn tất, sổ thợ ghi nhận khoản thu và HomeCare không thu thêm của khách.'
          : 'Khách có thể trả qua cổng thanh toán. Thợ có thể báo nợ sau 24 giờ kể từ lúc xong việc.'}
      </p>
      <fieldset className="space-y-4" disabled={disabled}>
        <label className="block">
          Lý do (bắt buộc, tối đa 500 ký tự)
          <textarea
            className={field}
            required
            maxLength={500}
            rows={4}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <button className={primary} disabled={!parsed.success}>
          {busy ? 'Đang gửi…' : 'Xác nhận kết luận'}
        </button>
      </fieldset>
      {disabled && !busy && <p>Trạng thái đã thay đổi. Hãy đóng hộp thoại để xem dữ liệu mới.</p>}
    </form>
  );
}

function DecisionForm({
  resolutionKey,
  lockedAmount,
  disabled,
  submit,
  onEdit,
}: {
  resolutionKey?: string;
  lockedAmount: number | null;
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
                {Object.entries(outcomes).map(([value, label]) => (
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
