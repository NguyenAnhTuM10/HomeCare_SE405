import {
  ChatMode,
  ServerEvent,
  type ChatMessage,
  type ChatParticipantRole,
  type ChatReadEvent,
} from '@homecare/shared';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, MessageCircle, ShieldCheck } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/auth-context';
import { ChatBubble, ChatComposer } from '@/components/chat';
import { ApiError } from '@/lib/api-client';
import { useRealtime, useRealtimeReconnect, useRealtimeServedBy } from '@/lib/realtime';
import { getChat, listChatMessages, markChatRead, sendChatMessage } from './chat-api';
import { chatRoleOf, leaveChat } from './chat-navigation';
import { applyRead, mergeMessages, unreadUpTo } from './chat-state';

type LoadState = 'loading' | 'ready' | 'gone' | 'error';

function errorMessage(failure: unknown) {
  return failure instanceof ApiError
    ? failure.message
    : 'Không thể kết nối máy chủ. Vui lòng thử lại.';
}

/**
 * HC-94 · Chat khách–thợ theo booking, một màn cho cả hai phía (vai trò lấy từ phiên đăng nhập).
 * Gửi qua REST; tin mới và "đã xem" đến qua socket dùng chung (HC-87); nối lại hoặc quay lại màn
 * thì tải lại bằng REST. Quyền xem/gửi do server quyết định. Spec: docs/specs/mobile-booking-chat.md.
 */
export default function BookingChatScreen() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  const { user } = useAuth();
  const id = (bookingId ?? '').toLowerCase();
  // Đổi booking thì tạo lại toàn bộ state của màn.
  return <BookingChat key={id} bookingId={id} role={chatRoleOf(user)} />;
}

function BookingChat({ bookingId, role }: { bookingId: string; role: ChatParticipantRole }) {
  const technician = role === 'TECHNICIAN';
  const tone = technician ? 'sky' : 'indigo';
  const counterpart = technician ? 'khách hàng' : 'kỹ thuật viên';
  const servedBy = useRealtimeServedBy();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [mode, setMode] = useState<ChatMode>(ChatMode.OPEN);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Mỗi lần tải mới (hoặc rời màn) tăng số này; phản hồi mang số cũ bị bỏ qua.
  const version = useRef(0);
  const focused = useRef(false);
  // Chặn bấm gửi hai lần trước khi state kịp cập nhật.
  const sendInFlight = useRef(false);
  const olderInFlight = useRef(false);
  const readInFlight = useRef<string | null>(null);

  const goBack = useCallback(() => leaveChat(role, bookingId), [role, bookingId]);

  const reload = useCallback(async () => {
    const current = ++version.current;
    setError('');
    try {
      const [summary, page] = await Promise.all([getChat(bookingId), listChatMessages(bookingId)]);
      if (current !== version.current) return;
      setMode(summary.mode);
      // Thay cả danh sách: ghép trang mới vào danh sách cũ có thể để hở một đoạn ở giữa.
      setMessages(mergeMessages([], page.items));
      setCursor(page.nextCursor);
      setState('ready');
    } catch (failure) {
      if (current !== version.current) return;
      if (failure instanceof ApiError && failure.code === 'NOT_FOUND') {
        setState('gone');
        return;
      }
      // Đang có tin thì giữ danh sách, chỉ báo lỗi.
      setState((prior) => (prior === 'ready' ? prior : 'error'));
      setError(errorMessage(failure));
    }
  }, [bookingId]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void reload();
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        goBack();
        return true;
      });
      return () => {
        focused.current = false;
        version.current += 1;
        back.remove();
      };
    }, [reload, goBack]),
  );

  useRealtime<ChatMessage>(ServerEvent.CHAT_MESSAGE_CREATED, (message) => {
    if (message.bookingId === bookingId)
      setMessages((current) => mergeMessages(current, [message]));
  });
  useRealtime<ChatReadEvent>(ServerEvent.CHAT_READ, (event) => {
    if (event.bookingId === bookingId) setMessages((current) => applyRead(current, event));
  });
  // Sự kiện lúc mất kết nối không được gửi bù.
  useRealtimeReconnect(() => {
    if (focused.current) void reload();
  });

  // Đang xem màn mà còn tin của bên kia chưa đọc: báo server đã đọc đến tin mới nhất.
  useEffect(() => {
    if (!focused.current) return;
    const upTo = unreadUpTo(messages, role);
    if (!upTo || readInFlight.current === upTo) return;
    readInFlight.current = upTo;
    markChatRead(bookingId, upTo)
      .then(() => {
        const readAt = new Date().toISOString();
        setMessages((current) =>
          applyRead(current, { readerRole: role, upToMessageId: upTo, readAt }),
        );
      })
      // Lỗi thì bỏ qua: lần có tin mới hoặc lần mở màn sau sẽ gửi lại.
      .catch(() => undefined)
      .finally(() => {
        readInFlight.current = null;
      });
  }, [bookingId, messages, role]);

  async function loadOlder() {
    if (!cursor || olderInFlight.current) return;
    olderInFlight.current = true;
    const current = version.current;
    setLoadingOlder(true);
    try {
      const page = await listChatMessages(bookingId, cursor);
      if (current !== version.current) return;
      setMessages((prior) => mergeMessages(prior, page.items));
      setCursor(page.nextCursor);
    } catch (failure) {
      if (current === version.current) setError(errorMessage(failure));
    } finally {
      olderInFlight.current = false;
      setLoadingOlder(false);
    }
  }

  async function send() {
    const typed = draft;
    const body = typed.trim();
    if (!body || sendInFlight.current) return;
    sendInFlight.current = true;
    setSending(true);
    setError('');
    try {
      const message = await sendChatMessage(bookingId, body);
      setMessages((current) => mergeMessages(current, [message]));
      // Chỉ xóa nếu người dùng chưa gõ thêm trong lúc chờ.
      setDraft((current) => (current === typed ? '' : current));
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'CHAT_READ_ONLY') {
        // Dòng "đã đóng" thay ô soạn tin, không cần báo lỗi thêm.
        setMode(ChatMode.READ_ONLY);
      } else if (failure instanceof ApiError && failure.code === 'NOT_FOUND') {
        setState('gone');
      } else {
        // Mất mạng hoặc lỗi server: tin có thể đã được lưu. Tải lại để người dùng thấy trước khi
        // bấm gửi lại (server không chống trùng).
        if (!(failure instanceof ApiError) || failure.status === 0 || failure.status >= 500) {
          await reload();
        }
        setError(errorMessage(failure));
      }
    } finally {
      sendInFlight.current = false;
      setSending(false);
    }
  }

  // FlatList đảo ngược: tin mới nhất nằm dưới cùng, kéo lên để tải tin cũ hơn.
  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} className="flex-1 bg-slate-50">
      <View className="flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={goBack}
          className="p-2"
        >
          <ArrowLeft size={22} color="#334155" />
        </Pressable>
        <View
          className={`h-11 w-11 items-center justify-center rounded-2xl ${technician ? 'bg-sky-100' : 'bg-indigo-100'}`}
        >
          <MessageCircle size={22} color={technician ? '#0369a1' : '#4338ca'} />
        </View>
        <View className="flex-1">
          <Text accessibilityRole="header" className="text-xl font-bold text-slate-950">
            Nhắn tin
          </Text>
          <Text className="text-sm text-slate-500">Với {counterpart} của lịch hẹn</Text>
        </View>
      </View>

      <View className="flex-row items-center gap-2 bg-slate-100 px-4 py-2">
        <ShieldCheck size={16} color="#475569" />
        <Text className="flex-1 text-xs text-slate-600">
          Số điện thoại và liên kết mạng xã hội trong tin nhắn được ẩn tự động.
        </Text>
      </View>
      {__DEV__ ? (
        <Text className="bg-slate-100 px-4 pb-2 text-xs text-slate-500">
          Realtime: {servedBy ?? 'đang kết nối…'}
        </Text>
      ) : null}

      {/* Android (edge-to-edge) cũng cần `behavior`, nếu không ô soạn tin nằm dưới bàn phím. */}
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        {error ? (
          <Text
            accessibilityRole="alert"
            className="mx-4 mt-3 rounded-2xl bg-rose-50 p-3 text-rose-800"
          >
            {error}
          </Text>
        ) : null}

        {state === 'loading' ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator accessibilityLabel="Đang tải tin nhắn" />
          </View>
        ) : null}

        {state === 'gone' ? (
          <View className="m-4 items-center gap-2 rounded-3xl border border-slate-200 bg-white p-8">
            <MessageCircle size={30} color="#94a3b8" />
            <Text className="text-center font-semibold text-slate-950">
              Không mở được cuộc trò chuyện
            </Text>
            <Text className="text-center text-slate-600">
              Lịch hẹn chưa có kỹ thuật viên, đã đổi người làm hoặc cuộc trò chuyện đã hết hạn.
            </Text>
          </View>
        ) : null}

        {state === 'error' ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void reload()}
            className="mx-4 mt-3 min-h-12 items-center justify-center rounded-xl border border-slate-200 bg-white"
          >
            <Text className="font-semibold text-slate-700">Thử lại</Text>
          </Pressable>
        ) : null}

        {state === 'ready' && messages.length === 0 ? (
          <View className="flex-1 items-center justify-center gap-2 p-8">
            <MessageCircle size={30} color="#94a3b8" />
            <Text className="text-center text-slate-600">
              {mode === ChatMode.OPEN
                ? `Chưa có tin nhắn. Gửi lời chào tới ${counterpart}.`
                : 'Chưa có tin nhắn.'}
            </Text>
          </View>
        ) : null}

        {state === 'ready' && messages.length > 0 ? (
          <FlatList
            inverted
            data={newestFirst}
            keyExtractor={(message) => message.id}
            renderItem={({ item }) => (
              <ChatBubble message={item} mine={item.senderRole === role} tone={tone} />
            )}
            contentContainerClassName="gap-2 px-4 py-3"
            onEndReached={() => void loadOlder()}
            onEndReachedThreshold={0.3}
            ListFooterComponent={
              loadingOlder ? (
                <View className="py-2">
                  <ActivityIndicator accessibilityLabel="Đang tải tin cũ hơn" />
                </View>
              ) : undefined
            }
            keyboardShouldPersistTaps="handled"
          />
        ) : null}

        {state === 'ready' && mode === ChatMode.OPEN ? (
          <ChatComposer
            value={draft}
            onChangeText={setDraft}
            onSend={() => void send()}
            sending={sending}
            tone={tone}
          />
        ) : null}
        {state === 'ready' && mode === ChatMode.READ_ONLY ? (
          <Text className="border-t border-slate-200 bg-white px-4 py-3 text-center text-sm text-slate-600">
            Cuộc trò chuyện đã đóng, bạn chỉ xem lại được tin cũ.
          </Text>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
