/** Chi tiết và xác nhận quyết định của admin theo spec đơn KTV §1. */
import {
  rejectTechnicianApplicationSchema,
  type ApplicationStatus,
  type TechnicianApplication,
} from '@homecare/shared';
import { useMutation } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../../../lib/api-client';

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Đã từ chối',
};

const skillLabels = { CLEANING: 'Dọn dẹp', REPAIR: 'Sửa chữa', APPLIANCE: 'Thiết bị gia dụng' };
const secondary =
  'min-h-12 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const primary =
  'inline-flex min-h-12 items-center gap-2 rounded-lg bg-slate-950 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50';
type Action = 'approve' | 'reject';

export function ApplicationDetails({
  application,
  onClose,
  onDecided,
  onStale,
}: {
  application: TechnicianApplication;
  onClose: () => void;
  onDecided: (application: TechnicianApplication) => void;
  /** Admin khác đã xử lý đơn này trước. */
  onStale: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [action, setAction] = useState<Action>();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const deciding = useRef(false);
  const decision = useMutation({
    mutationFn: ({ action, reason }: { action: Action; reason?: string }) =>
      api<TechnicianApplication>(`/admin/technician-applications/${application.id}/${action}`, {
        method: 'POST',
        ...(action === 'reject' ? { body: { reason } } : {}),
      }),
    // Mất mạng thì báo lỗi ngay để thử lại; mặc định React Query sẽ treo và khóa luôn hộp thoại.
    networkMode: 'always',
    onSuccess: onDecided,
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'TECHNICIAN_APPLICATION_DECIDED') onStale();
    },
    onSettled: () => {
      deciding.current = false;
    },
  });

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function confirm() {
    if (!action || deciding.current) return;
    if (action === 'reject') {
      const parsed = rejectTechnicianApplicationSchema.safeParse({ reason });
      if (!parsed.success) {
        setReasonError('Nhập lý do từ 3 đến 300 ký tự.');
        return;
      }
      deciding.current = true;
      decision.mutate({ action, reason: parsed.data.reason });
    } else {
      deciding.current = true;
      decision.mutate({ action });
    }
  }

  const entries = [
    ['Trạng thái', STATUS_LABELS[application.status]],
    ['Ngày nộp', new Date(application.createdAt).toLocaleString('vi-VN')],
    ['Email', application.email],
    ['Số điện thoại', application.phone],
    ['Kỹ năng', application.skills.map((skill) => skillLabels[skill]).join(', ')],
    ['Khu vực phục vụ', application.serviceAreas.join(', ')],
    ['Kinh nghiệm', `${application.experienceYears} năm`],
    ['Chứng chỉ', application.certificates],
    ['Giới thiệu', application.introduction],
    ...(application.decidedAt
      ? [['Ngày xử lý', new Date(application.decidedAt).toLocaleString('vi-VN')]]
      : []),
    ...(application.technicianCode ? [['Mã kỹ thuật viên', application.technicianCode]] : []),
    ...(application.rejectReason ? [['Lý do từ chối', application.rejectReason]] : []),
  ];

  return (
    <dialog
      ref={dialog}
      aria-labelledby="application-detail-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!deciding.current) onClose();
      }}
      className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-2xl bg-white p-4 text-slate-900 shadow-xl backdrop:bg-slate-950/40 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <h2
          id="application-detail-title"
          className="min-w-0 text-lg font-bold [overflow-wrap:anywhere]"
        >
          {application.fullName}
        </h2>
        <button className={secondary} disabled={decision.isPending} onClick={onClose}>
          Đóng
        </button>
      </div>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        {entries.map(([label, value]) => (
          <div key={label} className="min-w-0 text-sm">
            <dt className="font-semibold">{label}</dt>
            <dd className="mt-1 whitespace-pre-wrap text-slate-700 [overflow-wrap:anywhere]">
              {value || '—'}
            </dd>
          </div>
        ))}
      </dl>
      {application.status === 'PENDING' && (
        <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
          {!action ? (
            <div className="flex flex-wrap justify-end gap-2">
              <button className={secondary} onClick={() => setAction('reject')}>
                Từ chối
              </button>
              <button className={primary} onClick={() => setAction('approve')}>
                Duyệt
              </button>
            </div>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                confirm();
              }}
            >
              <p className="text-sm font-semibold">
                {action === 'approve'
                  ? `Bạn đã gọi ${application.phone} và xác nhận đúng email ${application.email}? Mã kỹ thuật viên sẽ gửi tới email này.`
                  : 'Từ chối đơn và gửi lý do qua email?'}
              </p>
              {action === 'reject' && (
                <label className="block text-sm font-semibold">
                  Lý do từ chối
                  <textarea
                    value={reason}
                    maxLength={300}
                    rows={3}
                    disabled={decision.isPending}
                    aria-required="true"
                    aria-invalid={Boolean(reasonError)}
                    aria-describedby={reasonError ? 'application-reason-error' : undefined}
                    onChange={(event) => {
                      setReason(event.target.value);
                      setReasonError('');
                    }}
                    className="mt-1 block w-full rounded-lg border border-slate-300 p-3 font-normal"
                  />
                  {reasonError && (
                    <span
                      role="alert"
                      id="application-reason-error"
                      className="mt-1 block text-rose-700"
                    >
                      {reasonError}
                    </span>
                  )}
                </label>
              )}
              {decision.isError && (
                <p role="alert" className="text-sm text-rose-700">
                  {decision.error instanceof ApiError
                    ? decision.error.message
                    : 'Chưa xử lý được đơn. Vui lòng thử lại.'}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  className={secondary}
                  disabled={decision.isPending}
                  onClick={() => {
                    setAction(undefined);
                    decision.reset();
                  }}
                >
                  Hủy
                </button>
                <button type="submit" className={primary} disabled={decision.isPending}>
                  {decision.isPending && <Loader2 size={16} className="animate-spin" />}
                  {decision.isPending
                    ? 'Đang xử lý…'
                    : action === 'approve'
                      ? 'Xác nhận duyệt'
                      : 'Xác nhận từ chối'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </dialog>
  );
}
