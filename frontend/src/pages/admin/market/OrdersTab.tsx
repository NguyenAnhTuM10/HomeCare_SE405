/**
 * Đơn con của Chợ (docs/specs/market.md mục 6, 7): xem sổ kép và lịch sử, phân xử trả hàng, tua nhanh khi demo.
 * Mọi quyết định chạy ở server; trang này chỉ gửi hành động và đọc lại kết quả.
 */
import type { AdminOrderDetail, SellerOrderView } from '@homecare/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FastForward, Truck } from 'lucide-react';
import { useRef, useState } from 'react';
import { ApiError, api } from '../../../lib/api-client';
import { date, Failure, field, Photo, primary, Queue, secondary } from '../support/ui';
import {
  accountLabels,
  money,
  orderLabels,
  reasonLabels,
  returnLabels,
  shipmentLabels,
} from './labels';

const path = '/admin/orders';

export function OrdersTab() {
  return (
    <Queue<SellerOrderView>
      path={path}
      labels={{ ALL: 'Tất cả', ...orderLabels }}
      initial="ALL"
      noun="đơn"
      prompt="đơn hàng"
      summary={(order) => (
        <>
          <span className="flex justify-between gap-3">
            <b className="truncate">{order.items.map((item) => item.title).join(', ')}</b>
            <b>{money(order.total)}</b>
          </span>
          <span className="block text-slate-600">
            {order.seller.name} ·{' '}
            {order.returnRequest && !['REJECTED', 'REFUNDED'].includes(order.returnRequest.status)
              ? returnLabels[order.returnRequest.status]
              : orderLabels[order.status]}
          </span>
        </>
      )}
      detail={(id) => <OrderDetail id={id} />}
    />
  );
}

/** Gửi một hành động rồi tải lại đơn và danh sách. Khóa chống bấm hai lần giữ nguyên khi thử lại vì mất mạng. */
function useOrderAction(id: string) {
  const cache = useQueryClient();
  const attempt = useRef<{ key: string; signature: string } | null>(null);
  return useMutation({
    mutationFn: ({ action, body }: { action: string; body?: unknown }) => {
      const signature = JSON.stringify([action, body]);
      if (attempt.current?.signature !== signature)
        attempt.current = { key: crypto.randomUUID(), signature };
      return api(`${path}/${id}/${action}`, {
        method: 'POST',
        body: body ?? {},
        headers: { 'Idempotency-Key': attempt.current.key },
      });
    },
    networkMode: 'always',
    onSuccess: () => {
      attempt.current = null;
      void cache.invalidateQueries({ queryKey: [path] });
    },
  });
}

function OrderDetail({ id }: { id: string }) {
  const detail = useQuery({
    queryKey: [path, 'detail', id],
    queryFn: () => api<AdminOrderDetail>(`${path}/${id}`),
  });
  const action = useOrderAction(id);
  if (detail.isPending) return <p>Đang tải đơn…</p>;
  if (detail.isError) return <Failure error={detail.error} retry={() => void detail.refetch()} />;
  const { order, buyerName, sellerName, ledger, history, demoTools } = detail.data;
  // Mỗi chặng giao cũng ghi lịch sử với cùng trạng thái; các chặng đã có danh sách riêng bên dưới.
  const changes = history.filter(
    ({ status, returnStatus }, index) =>
      status !== history[index - 1]?.status || returnStatus !== history[index - 1]?.returnStatus,
  );
  return (
    <div className="space-y-5">
      <div className="pr-8">
        <h2 className="text-lg font-bold">{orderLabels[order.status]}</h2>
        <p className="text-slate-600">
          {buyerName} mua của {sellerName} · {date(order.createdAt)}
          {order.trackingNo && ` · vận đơn ${order.trackingNo}`}
        </p>
      </div>
      <ul className="divide-y rounded-xl border">
        {order.items.map((item) => (
          <li key={item.variantId ?? item.ref.id} className="flex justify-between gap-3 p-3">
            <span>
              {item.title}
              {item.variantLabel && ` · ${item.variantLabel}`} × {item.qty}
            </span>
            <b>{money(item.unitPrice * item.qty)}</b>
          </li>
        ))}
        <li className="flex justify-between gap-3 p-3 text-slate-600">
          <span>
            Phí giao {money(order.shipping)}, bảo vệ {money(order.protection)}
          </span>
          <b className="text-slate-900">{money(order.total)}</b>
        </li>
      </ul>
      {order.returnRequest && (
        <ReturnCase order={order} busy={action.isPending} send={action.mutate} />
      )}
      {order.refund?.status === 'FAILED' && (
        <section className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-4">
          <h3 className="font-bold">Cổng từ chối hoàn {money(order.refund.amount)}</h3>
          <button
            className={primary}
            disabled={action.isPending}
            onClick={() => action.mutate({ action: 'retry-refund' })}
          >
            Hoàn tiền lại
          </button>
        </section>
      )}
      {demoTools && <DemoTools order={order} busy={action.isPending} send={action.mutate} />}
      {action.isError && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">
          {action.error instanceof ApiError
            ? action.error.message
            : 'Chưa gửi được. Kiểm tra mạng rồi thử lại.'}
        </p>
      )}
      <div className="grid gap-5 xl:grid-cols-2">
        <section>
          <h3 className="mb-2 font-bold">Sổ tiền</h3>
          {ledger.length === 0 && <p className="text-slate-600">Chưa thu tiền.</p>}
          <ul className="divide-y">
            {ledger.map((entry, index) => (
              <li key={index} className="flex justify-between gap-3 py-2">
                <span>
                  {accountLabels[entry.debit] ?? entry.debit} →{' '}
                  {accountLabels[entry.credit] ?? entry.credit}
                </span>
                <b>{money(entry.amount)}</b>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h3 className="mb-2 font-bold">Lịch sử</h3>
          <ul className="divide-y">
            {changes.map((entry, index) => (
              <li key={index} className="flex justify-between gap-3 py-2">
                <span>
                  {entry.returnStatus
                    ? returnLabels[entry.returnStatus]
                    : orderLabels[entry.status]}
                </span>
                <span className="text-slate-600">{date(entry.createdAt)}</span>
              </li>
            ))}
            {order.events.map((event) => (
              <li key={event.stage} className="flex justify-between gap-3 py-2">
                <span>{shipmentLabels[event.stage]}</span>
                <span className="text-slate-600">{date(event.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

type Send = (input: { action: string; body?: unknown }) => void;

function ReturnCase({ order, busy, send }: { order: SellerOrderView; busy: boolean; send: Send }) {
  const request = order.returnRequest!;
  const [note, setNote] = useState('');
  const resolve = (action: 'APPROVE' | 'REJECT' | 'CONFIRM_RECEIPT') =>
    send({ action: 'resolve', body: { action, note: note.trim() } });
  const canSend = note.trim().length > 0 && !busy;
  return (
    <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
      <h3 className="font-bold">Yêu cầu trả hàng: {reasonLabels[request.reason]}</h3>
      <p>{returnLabels[request.status]}</p>
      <p className="whitespace-pre-wrap">{request.note}</p>
      <div className="flex flex-wrap gap-2">
        {request.photoKeys.map((key) => (
          <Photo
            key={key}
            path={`/orders/${order.id}/photos/${key.split('/').at(-1)?.slice(0, -4)}`}
            alt="Ảnh người mua gửi"
            className="h-28 w-28 rounded-lg object-cover"
          />
        ))}
      </div>
      {request.decisionNote && <p>Ghi chú xử lý: {request.decisionNote}</p>}
      {['REVIEWING', 'RETURNING'].includes(request.status) && (
        <>
          <label className="block font-semibold">
            Ghi chú quyết định
            <textarea
              className={`${field} mt-1 font-normal`}
              rows={2}
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {request.status === 'REVIEWING' ? (
              <>
                <button className={primary} disabled={!canSend} onClick={() => resolve('APPROVE')}>
                  Cho trả hàng
                </button>
                <button className={secondary} disabled={!canSend} onClick={() => resolve('REJECT')}>
                  Bác yêu cầu
                </button>
              </>
            ) : (
              <button
                className={primary}
                disabled={!canSend}
                onClick={() => resolve('CONFIRM_RECEIPT')}
              >
                Xác nhận hàng đã về, hoàn tiền
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** Chỉ hiện khi server bật DEMO_TOOLS. Kéo hạn về hiện tại rồi để chính luồng xử lý hạn chạy, không sửa trạng thái. */
function DemoTools({ order, busy, send }: { order: SellerOrderView; busy: boolean; send: Send }) {
  const request = order.returnRequest?.status;
  const canAdvance =
    ['AWAITING_PICKUP', 'SHIPPING'].includes(order.status) || request === 'RETURNING';
  const deadline =
    order.status === 'PENDING_PAYMENT'
      ? { body: 'PAYMENT', label: 'Hết 15 phút giữ hàng' }
      : request === 'OPEN'
        ? { body: 'RESPONSE', label: 'Hết 48 giờ người bán trả lời' }
        : order.status === 'DELIVERED' && !request
          ? { body: 'REPORT', label: 'Hết hạn báo lỗi, nhả tiền' }
          : null;
  if (!canAdvance && !deadline) return null;
  return (
    <section className="space-y-3 rounded-xl border border-sky-200 bg-sky-50 p-4">
      <h3 className="font-bold">Tua nhanh khi demo</h3>
      <div className="flex flex-wrap gap-2">
        {canAdvance && (
          <button
            className={`${primary} inline-flex items-center gap-2`}
            disabled={busy}
            onClick={() => send({ action: 'advance' })}
          >
            <Truck size={16} />
            Đẩy vận đơn một chặng
          </button>
        )}
        {deadline && (
          <button
            className={`${secondary} inline-flex items-center gap-2 bg-white`}
            disabled={busy}
            onClick={() => send({ action: 'accelerate', body: { deadline: deadline.body } })}
          >
            <FastForward size={16} />
            {deadline.label}
          </button>
        )}
      </div>
    </section>
  );
}
