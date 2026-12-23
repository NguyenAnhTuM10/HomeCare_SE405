/**
 * Các nút quyết định và hộp thoại xác nhận của chúng (docs/specs/resale.md mục 6.6).
 * Mọi quyết định đi qua một chỗ này để luôn có câu nói hậu quả và lý do bắt buộc.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api, ApiError } from '../../../lib/api-client';
import { field, Modal, primary, secondary } from '../support/ui';
import {
  decisionRequest,
  decisions,
  reasonValid,
  resaleErrorMessage,
  type DecisionKind,
  type DecisionTarget,
} from './resale';

/**
 * Yêu cầu:
 * - Mỗi nút mở `Modal` với `decisions[kind]`: hậu quả, ô lý do (5–500 ký tự), ô "Vô hiệu phiếu kiểm định" khi
 *   `canInvalidate` và tin đang có phiếu còn hiệu lực (`invalidatable`).
 * - Khóa bằng ref ngay lần bấm đầu như `Disputes.tsx`; lỗi hiện trong hộp thoại, không đóng.
 * - Xong hoặc lỗi đều làm mới mọi truy vấn có khóa bắt đầu bằng `/admin/resale` rồi mới cho bấm tiếp.
 */
export function Decisions({
  kinds,
  target,
  invalidatable,
}: {
  kinds: DecisionKind[];
  target: DecisionTarget;
  invalidatable: boolean;
}) {
  const client = useQueryClient();
  const [kind, setKind] = useState<DecisionKind>();
  const [reason, setReason] = useState('');
  const [invalidate, setInvalidate] = useState(false);
  // React vẽ lại chậm hơn cú bấm đúp nên khóa bằng ref, không chỉ dựa vào `isPending`.
  const sending = useRef(false);
  const mutation = useMutation({
    mutationFn: ({ path, body }: ReturnType<typeof decisionRequest>) =>
      api<unknown>(path, { method: 'POST', body }),
    onSuccess: () => setKind(undefined),
    // Lỗi mạng hoặc xung đột: server có thể đã ghi quyết định, phải đọc lại trước khi cho bấm tiếp.
    onSettled: async () => {
      await client.invalidateQueries({
        predicate: ({ queryKey }) => String(queryKey[0]).startsWith('/admin/resale'),
      });
      sending.current = false;
    },
  });
  const busy = mutation.isPending;
  const open = (next: DecisionKind) => {
    mutation.reset();
    setReason('');
    setInvalidate(false);
    setKind(next);
  };
  const dialog = kind && decisions[kind];
  // Sau khi làm mới, quyết định đang mở có thể không còn hợp lệ: giữ hộp thoại để đọc lỗi, khóa nút gửi.
  const allowed = !!kind && kinds.includes(kind);
  const showInvalidate = !!dialog?.canInvalidate && invalidatable;
  const ready = allowed && !busy && reasonValid(reason);
  return (
    <>
      {kinds.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t pt-4">
          {kinds.map((item) => (
            <button
              key={item}
              type="button"
              className={decisions[item].danger ? `${secondary} text-rose-700` : secondary}
              disabled={busy}
              onClick={() => open(item)}
            >
              {decisions[item].title}
            </button>
          ))}
        </div>
      )}
      {dialog && (
        <Modal title={dialog.title} busy={busy} close={() => setKind(undefined)}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (sending.current || !kind || !ready) return;
              sending.current = true;
              mutation.mutate(decisionRequest(kind, target, reason, showInvalidate && invalidate));
            }}
          >
            <p>{dialog.consequence}</p>
            <label className="block">
              Lý do (bắt buộc, 5–500 ký tự)
              <textarea
                className={field}
                required
                maxLength={500}
                rows={4}
                disabled={busy}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {showInvalidate && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={invalidate}
                  onChange={(e) => setInvalidate(e.target.checked)}
                />
                Vô hiệu phiếu kiểm định
              </label>
            )}
            {mutation.error && (
              <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">
                {resaleErrorMessage(
                  mutation.error instanceof ApiError ? mutation.error.code : undefined,
                )}
              </p>
            )}
            <button className={primary} disabled={!ready}>
              {dialog.confirm}
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
