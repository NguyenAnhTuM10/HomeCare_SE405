import {
  ChatMode,
  ServerEvent,
  type ChatMessage,
  type ChatReadEvent,
  type ChatSummary,
} from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { MessageCircle } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useAuth } from '@/auth/auth-context';
import { useRealtime, useRealtimeReconnect } from '@/lib/realtime';
import { getChat } from './chat-api';
import { chatRoleOf, openChat } from './chat-navigation';

/**
 * HC-94 · Nút mở chat khách–thợ, đặt ở chi tiết lịch hẹn (khách) và chi tiết công việc (thợ).
 * Hiện hay ẩn theo `GET /chats/:bookingId` (server quyết định, app không lặp lại luật trạng thái):
 * không có chat cho người này (404) hoặc chưa tải được thì không hiện gì. Kèm số tin chưa đọc vì
 * chưa có push khi có tin mới. Màn chi tiết đổi `key` theo trạng thái booking để nút tải lại.
 */
export function ChatButton({ bookingId }: { bookingId: string }) {
  const { user } = useAuth();
  const role = chatRoleOf(user);
  const technician = role === 'TECHNICIAN';
  const id = bookingId.toLowerCase();
  const [summary, setSummary] = useState<ChatSummary | null>(null);
  const version = useRef(0);
  const focused = useRef(false);

  const load = useCallback(async () => {
    const current = ++version.current;
    try {
      const result = await getChat(id);
      if (current === version.current) setSummary(result);
    } catch {
      // 404 = chưa có / không còn chat cho người này. Lỗi khác: màn chi tiết đã tự báo lỗi tải.
      if (current === version.current) setSummary(null);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void load();
      return () => {
        focused.current = false;
        version.current += 1;
      };
    }, [load]),
  );

  // Màn chi tiết nằm trong tab nên vẫn sống khi đang mở chat: chỉ tải lại khi đang hiện.
  useRealtime<ChatMessage>(ServerEvent.CHAT_MESSAGE_CREATED, (message) => {
    if (focused.current && message.bookingId === id) void load();
  });
  useRealtime<ChatReadEvent>(ServerEvent.CHAT_READ, (event) => {
    if (focused.current && event.bookingId === id) void load();
  });
  useRealtimeReconnect(() => {
    if (focused.current) void load();
  });

  if (!summary) return null;

  const label =
    summary.mode === ChatMode.READ_ONLY
      ? 'Xem tin nhắn'
      : technician
        ? 'Nhắn tin với khách hàng'
        : 'Nhắn tin với kỹ thuật viên';
  const unread = summary.unreadCount;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread > 0 ? `${label}, ${unread} tin chưa đọc` : label}
      onPress={() => openChat(role, id)}
      className={`flex-row items-center justify-center gap-2 rounded-xl border px-4 ${technician ? 'min-h-11 border-sky-200 bg-sky-50' : 'min-h-12 border-indigo-200 bg-indigo-50'}`}
    >
      <MessageCircle size={18} color={technician ? '#0369a1' : '#4338ca'} />
      <Text className={technician ? 'font-bold text-sky-700' : 'font-semibold text-indigo-700'}>
        {label}
      </Text>
      {unread > 0 ? (
        <View className="h-6 min-w-6 items-center justify-center rounded-full bg-rose-600 px-1.5">
          <Text className="text-xs font-bold text-white">{unread > 99 ? '99+' : unread}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}
