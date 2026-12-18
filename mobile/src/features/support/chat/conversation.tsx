/**
 * Giao diện hội thoại HC-99, tải /support/tickets/:id và /messages.
 * Theo dõi phòng ticket, gửi tin và POST /handoff khi bot đang trả lời.
 */
import {
  ServerEvent,
  type SupportTicket,
  type SupportMessage,
  type SupportActorKind,
} from '@homecare/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { useRealtime, useRealtimeReconnect, useWatch } from '@/lib/realtime';
import { ApiError } from '@/lib/api-client';
import { getTicket, handoff, messages, sendMessage } from './api';
import { latestTicket, mergeMessages } from './state';
import { Composer } from './composer';

const statusLabels = {
  BOT: 'Trợ lý tự động',
  WAITING_STAFF: 'Đang chờ nhân viên',
  IN_PROGRESS: 'Nhân viên đang hỗ trợ',
  RESOLVED: 'Đã đóng',
};
const senders: Record<SupportActorKind, [string, string]> = {
  BOT: ['Trợ lý', 'self-start bg-sky-100'],
  STAFF: ['Nhân viên', 'self-start bg-emerald-100'],
  CUSTOMER: ['Bạn', 'self-end bg-indigo-600'],
  SYSTEM: ['Hệ thống', 'self-center bg-slate-200'],
};
function Bubble({ item }: { item: SupportMessage }) {
  const [name, color] = senders[item.senderKind];
  const mine = item.senderKind === 'CUSTOMER';
  return (
    <View className={'my-1 max-w-[85%] rounded-2xl px-4 py-3 ' + color}>
      <Text className={mine ? 'mb-1 text-xs text-indigo-100' : 'mb-1 text-xs text-slate-600'}>
        {name} ·{' '}
        {new Date(item.createdAt).toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
        })}
      </Text>
      <Text className={mine ? 'text-base text-white' : 'text-base text-slate-950'}>
        {item.body}
      </Text>
    </View>
  );
}

export function Conversation({
  initial,
  draft,
  restart,
}: {
  initial: SupportTicket;
  draft: string;
  restart: () => void;
}) {
  const [ticket, setTicket] = useState(initial);
  const id = ticket.id;
  const [items, setItems] = useState<SupportMessage[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const locked = useRef(false);

  const load = useCallback(
    async (before?: string) => {
      const version = ++request.current;
      setLoading(true);
      setError('');
      try {
        const [current, page] = await Promise.all([getTicket(id), messages(id, before)]);
        if (version !== request.current) return;
        setTicket((old) => latestTicket(old, current));
        setItems((old) => mergeMessages(old, page.items, id));
        setCursor(page.nextCursor);
      } catch {
        if (version === request.current) setError('Không tải được hội thoại.');
      } finally {
        if (version === request.current) setLoading(false);
      }
    },
    [id],
  );

  // Socket tự vào lại phòng ticket.watch. REST bù tin và trạng thái trong
  // thời gian mất mạng, giữ các tin đến trong lúc chờ phản hồi.
  useWatch('ticket', id);
  useRealtime(ServerEvent.SUPPORT_MESSAGE_CREATED, (message: SupportMessage) => {
    if (message.ticketId === id) setItems((old) => mergeMessages(old, [message], id));
  });
  useRealtime(ServerEvent.SUPPORT_TICKET_UPDATED, (next: SupportTicket) =>
    setTicket((old) => latestTicket(old, next)),
  );
  useRealtimeReconnect(() => void load());
  useEffect(() => {
    void load();
  }, [load]);

  async function submit(body?: string) {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      if (body) {
        const message = await sendMessage(id, body);
        setItems((old) => mergeMessages(old, [message], id));
      } else {
        const next = await handoff(id);
        setTicket((old) => latestTicket(old, next));
      }
      return true;
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'SUPPORT_TICKET_RESOLVED') void load();
      else setError(body ? 'Không gửi được tin nhắn.' : 'Không chuyển được tới nhân viên.');
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <View className="min-h-14 flex-row items-center gap-2 bg-indigo-50 px-4">
        <Text className="flex-1 font-semibold text-indigo-800">{statusLabels[ticket.status]}</Text>
        {ticket.status === 'BOT' && (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void submit()}
            className="justify-center rounded-xl bg-indigo-600 px-3 py-3"
          >
            <Text className="font-semibold text-white">Gặp nhân viên</Text>
          </Pressable>
        )}
      </View>
      {!!error && (
        <Pressable accessibilityRole="button" className="p-4" onPress={() => void load()}>
          <Text className="text-rose-700">{error} Chạm để tải lại.</Text>
        </Pressable>
      )}
      <FlatList
        inverted
        className="flex-1"
        contentContainerStyle={{ padding: 16 }}
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <Bubble item={item} />}
        ListFooterComponent={
          loading ? (
            <ActivityIndicator />
          ) : cursor ? (
            <Pressable accessibilityRole="button" className="p-4" onPress={() => void load(cursor)}>
              <Text className="text-center text-indigo-700">Xem tin cũ hơn</Text>
            </Pressable>
          ) : undefined
        }
      />
      {ticket.status === 'RESOLVED' ? (
        <Pressable accessibilityRole="button" onPress={restart} className="p-4">
          <Text className="text-center font-bold text-indigo-700">Mở yêu cầu mới</Text>
        </Pressable>
      ) : (
        <Composer busy={busy} send={submit} draft={draft} />
      )}
    </>
  );
}
