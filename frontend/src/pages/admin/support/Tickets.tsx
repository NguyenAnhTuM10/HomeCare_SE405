/**
 * HC-78: đọc /support/tickets, gửi và nhận /messages, đóng qua /resolve.
 * Đồng bộ phòng ticket với lịch sử REST khi kết nối lại.
 */
import {
  ClientEvent,
  ServerEvent,
  RealtimeNamespace,
  SUPPORT_MESSAGE_MAX_LENGTH,
  type SupportTicket,
  type SupportTicketStatus,
  type SupportMessage,
  type SupportMessagePage,
  type WatchAck,
} from '@homecare/shared';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getAccessToken, onAuthChange } from '../../../lib/api-client';
import { mergeMessages } from './support';
import { date, Failure, field, Modal, primary, Queue, secondary } from './ui';

const path = '/support/tickets';
const labels: Record<SupportTicketStatus, string> = {
  WAITING_STAFF: 'Đang chờ nhân viên',
  IN_PROGRESS: 'Đang xử lý',
  BOT: 'Bot đang hỗ trợ',
  RESOLVED: 'Đã đóng',
};
const actors = {
  STAFF: ['Nhân viên', 'ml-auto bg-sky-700 text-white'],
  CUSTOMER: ['Khách hàng', 'bg-slate-100 text-slate-900'],
  BOT: ['Bot', 'bg-violet-50 text-violet-900'],
  SYSTEM: ['Hệ thống', 'mx-auto bg-amber-50 text-amber-900'],
} as const;

export function Tickets() {
  return (
    <Queue<SupportTicket>
      path={path}
      labels={labels}
      initial="WAITING_STAFF"
      noun="ticket"
      prompt="ticket để xem hội thoại"
      summary={(t) => (
        <>
          <div className="flex flex-wrap justify-between gap-1">
            <strong>Ticket #{t.id.slice(0, 8)}</strong>
            <span className="text-xs text-slate-500">{date(t.lastMessageAt)}</span>
          </div>
          <p className="truncate text-slate-600">Khách {t.customerId}</p>
        </>
      )}
      detail={(id) => <Conversation id={id} />}
    />
  );
}

function useTicketRoom(id: string) {
  const client = useQueryClient();
  const [live, setLive] = useState(false);
  useEffect(() => {
    const socket = io(RealtimeNamespace, {
      transports: ['websocket'],
      auth: (cb) => cb({ token: getAccessToken() }),
    });
    const refresh = async () => {
      // Hủy cả lần tải đầu đang dở để ảnh chụp trước khi vào phòng không làm mất tin mới.
      const filter = { queryKey: ['ticket', id] };
      await client.cancelQueries(filter);
      await client.invalidateQueries(filter);
    };
    // Sau khi vào lại phòng, lấy bù các tin và thay đổi trạng thái đã bỏ lỡ.
    socket.on(ServerEvent.READY, () => {
      socket.emit(ClientEvent.WATCH_TICKET, { ticketId: id }, (ack: WatchAck) => {
        if (socket.connected && ack.ok) {
          setLive(true);
          void refresh();
        }
      });
    });
    socket.on(ServerEvent.SUPPORT_MESSAGE_CREATED, (message: SupportMessage) => {
      if (message.ticketId !== id) return;
      client.setQueryData<InfiniteData<SupportMessagePage>>(['ticket', id, 'messages'], (old) => {
        if (!old || old.pages.some((p) => p.items.some((m) => m.id === message.id))) return old;
        return {
          ...old,
          pages: old.pages.map((page, i) =>
            i === 0 ? { ...page, items: mergeMessages(page.items, message) } : page,
          ),
        };
      });
      // Một yêu cầu REST đang chạy có thể ghi đè bản tin vừa nhận.
      if (client.isFetching({ queryKey: ['ticket', id, 'messages'] })) void refresh();
    });
    socket.on(ServerEvent.SUPPORT_TICKET_UPDATED, (ticket: SupportTicket) => {
      if (ticket.id === id) {
        void refresh();
        void client.invalidateQueries({ queryKey: [path] });
      }
    });
    socket.on('disconnect', () => setLive(false));
    const unsubscribe = onAuthChange((user) => {
      socket.disconnect();
      if (user) socket.connect();
    });
    return () => {
      unsubscribe();
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [client, id]);
  return live;
}

function Conversation({ id }: { id: string }) {
  const live = useTicketRoom(id);
  const client = useQueryClient();
  const [body, setBody] = useState('');
  // Hộp thoại xác nhận đóng ticket: đóng là không gửi tin được nữa, nên hỏi lại trước khi gọi /resolve.
  const [confirmClose, setConfirmClose] = useState(false);
  const url = path + '/' + id;
  const refetchInterval = live ? false : 5000;
  const ticket = useQuery({
    queryKey: ['ticket', id],
    queryFn: () => api<SupportTicket>(url),
    refetchInterval,
  });
  const messages = useInfiniteQuery({
    queryKey: ['ticket', id, 'messages'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api<SupportMessagePage>(url + '/messages', { query: { before: pageParam } }),
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval,
  });
  const action = useMutation({
    mutationFn: (kind: 'messages' | 'resolve') =>
      api(url + '/' + kind, {
        method: 'POST',
        body: kind === 'messages' ? { body: body.trim() } : undefined,
      }),
    onSuccess: () => setBody(''),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: [path] }),
        client.invalidateQueries({ queryKey: ['ticket', id] }),
      ]),
  });
  const thread = useRef<HTMLDivElement>(null);
  const newest = messages.data?.pages[0]?.items[0]?.id;
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [newest]);
  const t = ticket.data;
  if (!t)
    return ticket.isPending ? (
      <p>Đang tải ticket…</p>
    ) : (
      <Failure error={ticket.error} retry={() => ticket.refetch()} />
    );
  const closed = t.status === 'RESOLVED';
  return (
    <div className="space-y-3">
      <header className="space-y-1 pr-8">
        <h2 className="text-lg font-bold">Ticket #{id.slice(0, 8)}</h2>
        <p className="font-medium text-sky-700">{labels[t.status]}</p>
        {t.bookingId && <p className="break-all">Mã lịch {t.bookingId}</p>}
      </header>
      <Failure error={ticket.error} retry={() => ticket.refetch()} />
      <div
        ref={thread}
        role="log"
        aria-label="Tin nhắn"
        className="h-[42vh] space-y-3 overflow-auto border-y py-4"
      >
        {messages.hasNextPage && (
          <button
            className={secondary}
            disabled={messages.isFetching}
            onClick={() => messages.fetchNextPage()}
          >
            Xem tin cũ hơn
          </button>
        )}
        {messages.isPending && <p>Đang tải tin nhắn…</p>}
        {messages.data?.pages
          .flatMap((p) => p.items)
          .reverse()
          .map((m) => {
            const [name, color] = actors[m.senderKind];
            return (
              <article key={m.id} className={`w-fit max-w-[85%] rounded-xl px-4 py-3 ${color}`}>
                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                  <strong>{name}</strong>
                  <time dateTime={m.createdAt}>{date(m.createdAt)}</time>
                </div>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
              </article>
            );
          })}
      </div>
      <Failure error={messages.error} retry={() => messages.refetch()} />
      <Failure error={action.error} />
      {!closed && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (body.trim() && !action.isPending) action.mutate('messages');
          }}
        >
          <textarea
            className={field}
            aria-label="Trả lời"
            placeholder="Nhập câu trả lời…"
            value={body}
            disabled={action.isPending}
            onChange={(e) => setBody(e.target.value)}
            maxLength={SUPPORT_MESSAGE_MAX_LENGTH}
          />
          <div className="flex flex-wrap justify-between gap-2">
            <button
              type="button"
              disabled={action.isPending}
              className={secondary}
              onClick={() => {
                action.reset();
                setConfirmClose(true);
              }}
            >
              Đóng ticket
            </button>
            <button disabled={!body.trim() || action.isPending} className={primary}>
              Gửi trả lời
            </button>
          </div>
        </form>
      )}
      {confirmClose && (
        <Modal title="Đóng ticket" busy={action.isPending} close={() => setConfirmClose(false)}>
          <p>Đóng ticket này? Sau khi đóng, bạn chỉ có thể xem lại hội thoại.</p>
          <Failure error={action.error} />
          <div className="flex justify-end gap-2">
            <button
              className={secondary}
              disabled={action.isPending}
              onClick={() => setConfirmClose(false)}
            >
              Hủy
            </button>
            {/* Chỉ đóng hộp thoại khi server đã nhận /resolve; lỗi thì giữ hộp thoại để hiện thông báo. */}
            <button
              className={primary}
              disabled={action.isPending}
              onClick={() => action.mutate('resolve', { onSuccess: () => setConfirmClose(false) })}
            >
              Đóng ticket
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
