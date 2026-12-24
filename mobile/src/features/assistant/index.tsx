import { ASSISTANT_MESSAGE_MAX_LENGTH, type AssistantMessage } from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { ArrowLeft, Bot, Info, SquarePen } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChatBubble, ChatComposer } from '@/components/chat';
import { ApiError } from '@/lib/api-client';
import {
  createConversation,
  latestConversation,
  listAssistantMessages,
  sendAssistantMessage,
} from './assistant-api';
import { AssistantCards } from './assistant-cards';
import { ASSISTANT_SUGGESTIONS, mergeAssistantMessages, sendFailureKind } from './assistant-state';
import { useDraftActions } from './use-draft-actions';
import { useVoiceInput } from './use-voice-input';
import { VoiceInputButton } from './voice-input-button';
import { VoiceInputSheet } from './voice-input-sheet';
import { appendTranscript } from './voice-input-state';
import { useHardwareBack } from '@/lib/use-hardware-back';
import { goBackOr } from '@/lib/navigation';

type LoadState = 'loading' | 'ready' | 'error';

/**
 * `id` null: chưa có hội thoại (khách mới, hoặc vừa bấm "Cuộc trò chuyện mới"); hội thoại chỉ được tạo khi gửi
 * tin đầu tiên. `resolved` false: chưa hỏi server hội thoại gần nhất.
 */
interface ConversationRef {
  id: string | null;
  resolved: boolean;
}

interface PendingTurn {
  text: string;
  createdAt: string;
}

function errorMessage(failure: unknown) {
  return failure instanceof ApiError
    ? failure.message
    : 'Không thể kết nối máy chủ. Vui lòng thử lại.';
}

function failureInfo(failure: unknown) {
  return failure instanceof ApiError ? { status: failure.status, code: failure.code } : undefined;
}

/** Về màn đã mở trợ lý; mở thẳng từ liên kết thì về Đặt lịch. */
function leaveAssistant() {
  goBackOr('/customer/booking');
}

/**
 * HC-58 · Đặt lịch bằng chat với trợ lý AI (server: HC-53, docs/specs/assistant.md).
 * Gửi tin qua REST và nhận câu trả lời trong cùng response (đồng bộ, không realtime). Thẻ dịch vụ, báo giá,
 * lịch hẹn và lịch nháp do server dựng; lịch chỉ được tạo khi khách bấm Xác nhận trên thẻ lịch nháp.
 * Spec: docs/specs/mobile-assistant-chat.md.
 */
export default function AssistantScreen() {
  const drafts = useDraftActions();
  const [conversation, setConversationState] = useState<ConversationRef>({
    id: null,
    resolved: false,
  });
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  // HC-96: nút mic trong thanh soạn + panel ghi âm, nhận dạng giọng nói tiếng Việt trên máy. Câu nói được
  // chèn vào ô soạn, không tự gửi: khách xem lại rồi bấm Gửi như khi gõ tay.
  const voice = useVoiceInput({
    onTranscript: (spoken) =>
      setText((current) => appendTranscript(current, spoken, ASSISTANT_MESSAGE_MAX_LENGTH)),
  });
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [now, setNow] = useState(Date.now);
  // Bản sao đồng bộ của hội thoại đang mở, để phản hồi đến muộn biết mình còn thuộc hội thoại này không.
  const conversationRef = useRef(conversation);
  // Mỗi lần tải mới (hoặc đổi hội thoại) tăng số này; phản hồi mang số cũ bị bỏ qua.
  const version = useRef(0);
  // Chặn bấm gửi hai lần trước khi state kịp cập nhật.
  const sendInFlight = useRef(false);
  const olderInFlight = useRef(false);

  const setConversation = useCallback((next: ConversationRef) => {
    conversationRef.current = next;
    setConversationState(next);
  }, []);

  useEffect(() => {
    // Hạn 15 phút của lịch nháp và khung giờ còn đặt được tự cập nhật khi khách để màn hình lâu.
    const interval = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

  const reload = useCallback(async () => {
    const current = ++version.current;
    setError('');
    try {
      let { id } = conversationRef.current;
      if (!conversationRef.current.resolved) {
        id = (await latestConversation())?.id ?? null;
        if (current !== version.current) return;
        setConversation({ id, resolved: true });
      }
      if (!id) {
        setMessages([]);
        setCursor(null);
        setState('ready');
        return;
      }
      const page = await listAssistantMessages(id);
      if (current !== version.current) return;
      // Thay cả danh sách: ghép trang mới vào danh sách cũ có thể để hở một đoạn ở giữa.
      setMessages(mergeAssistantMessages([], page.items));
      setCursor(page.nextCursor);
      setState('ready');
    } catch (failure) {
      if (current !== version.current) return;
      if (failure instanceof ApiError && failure.code === 'NOT_FOUND') {
        // Hội thoại không còn: bắt đầu lại từ đầu, lần gửi sau tạo hội thoại mới.
        setConversation({ id: null, resolved: true });
        setMessages([]);
        setCursor(null);
        setState('ready');
        return;
      }
      // Đang có tin thì giữ danh sách, chỉ báo lỗi.
      setState((prior) => (prior === 'ready' ? prior : 'error'));
      setError(errorMessage(failure));
    }
  }, [setConversation]);

  useHardwareBack(leaveAssistant);
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
      void reload();
      return () => {
        version.current += 1;
      };
    }, [reload]),
  );

  async function loadOlder() {
    const id = conversationRef.current.id;
    if (!id || !cursor || olderInFlight.current) return;
    olderInFlight.current = true;
    const current = version.current;
    setLoadingOlder(true);
    try {
      const page = await listAssistantMessages(id, cursor);
      if (current !== version.current) return;
      setMessages((prior) => mergeAssistantMessages(prior, page.items));
      setCursor(page.nextCursor);
    } catch (failure) {
      if (current === version.current) setError(errorMessage(failure));
    } finally {
      olderInFlight.current = false;
      setLoadingOlder(false);
    }
  }

  async function send(typed: string) {
    const body = typed.trim();
    if (!body || sendInFlight.current || state !== 'ready') return;
    sendInFlight.current = true;
    setError('');
    setPending({ text: body, createdAt: new Date().toISOString() });
    // Xóa ô soạn ngay (tin hiện ở bong bóng chờ); lỗi thì trả lại nếu khách chưa gõ gì mới.
    setText((current) => (current === typed ? '' : current));
    let id = conversationRef.current.id;
    try {
      if (!id) {
        id = (await createConversation()).id;
        setConversation({ id, resolved: true });
      }
      const result = await sendAssistantMessage(id, body);
      // Thẻ lịch nháp mới tính "còn N phút" theo giờ hiện tại, không theo lần cập nhật 30 giây trước.
      setNow(Date.now());
      // Khách đã mở hội thoại khác trong lúc chờ thì không chèn tin vào hội thoại đang xem.
      if (conversationRef.current.id === id) {
        setMessages((current) =>
          mergeAssistantMessages(current, [result.userMessage, result.reply]),
        );
      }
    } catch (failure) {
      const kind = sendFailureKind(failureInfo(failure));
      if (kind === 'conversation-gone' && conversationRef.current.id === id) {
        version.current += 1;
        setConversation({ id: null, resolved: true });
        setMessages([]);
        setCursor(null);
        drafts.reset();
        setError('Cuộc trò chuyện không còn. Gửi lại để bắt đầu cuộc trò chuyện mới.');
      } else if (kind === 'uncertain') {
        // Mất mạng hoặc lỗi server: tin có thể đã được lưu. Tải lại để khách thấy trước khi gửi lại.
        await reload();
        setError(`${errorMessage(failure)} Kiểm tra tin đã gửi chưa trước khi gửi lại.`);
      } else {
        setError(errorMessage(failure));
      }
      setText((current) => (current ? current : body));
    } finally {
      sendInFlight.current = false;
      setPending(null);
    }
  }

  function startNewConversation() {
    if (pending || drafts.confirming) return;
    version.current += 1;
    setConversation({ id: null, resolved: true });
    setMessages([]);
    setCursor(null);
    setError('');
    setState('ready');
    drafts.reset();
  }

  const asking = !!pending;
  const canStartNew = !asking && !drafts.confirming && messages.length > 0;
  // FlatList đảo ngược: tin mới nhất nằm dưới cùng, kéo lên để tải tin cũ hơn.
  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);
  const empty = state === 'ready' && messages.length === 0 && !pending;
  // FlatList chỉ vẽ lại ô khi `data` hoặc `extraData` đổi: thẻ cần vẽ lại khi trạng thái lịch nháp, giờ
  // hiện tại hoặc trạng thái chờ trả lời đổi.
  const cardState = useMemo(
    () => ({ viewOf: drafts.viewOf, now, asking }),
    [drafts.viewOf, now, asking],
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} className="flex-1 bg-slate-50">
      <View className="flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={leaveAssistant}
          className="p-2"
        >
          <ArrowLeft size={22} color="#334155" />
        </Pressable>
        <View className="h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100">
          <Bot size={22} color="#4338ca" />
        </View>
        <View className="flex-1">
          <Text accessibilityRole="header" className="text-xl font-bold text-slate-950">
            Trợ lý đặt lịch
          </Text>
          <Text className="text-sm text-slate-500">Trả lời bởi AI, có thể nhầm</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cuộc trò chuyện mới"
          accessibilityState={{ disabled: !canStartNew }}
          disabled={!canStartNew}
          onPress={startNewConversation}
          className={`p-2 ${canStartNew ? '' : 'opacity-40'}`}
        >
          <SquarePen size={22} color="#334155" />
        </Pressable>
      </View>

      <View className="flex-row gap-2 bg-slate-100 px-4 py-2">
        <Info size={16} color="#475569" />
        <Text className="flex-1 text-xs leading-4 text-slate-600">
          Lịch chỉ được đặt khi bạn bấm Xác nhận trên thẻ lịch nháp. Tin nhắn được gửi tới dịch vụ
          AI (Google Gemini) để trả lời, đừng nhập mật khẩu hay thông tin nhạy cảm.
        </Text>
      </View>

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
            <ActivityIndicator accessibilityLabel="Đang tải cuộc trò chuyện" />
          </View>
        ) : null}

        {state === 'error' ? (
          <View className="flex-1">
            <Pressable
              accessibilityRole="button"
              onPress={() => void reload()}
              className="mx-4 mt-3 min-h-12 items-center justify-center rounded-xl border border-slate-200 bg-white"
            >
              <Text className="font-semibold text-slate-700">Thử lại</Text>
            </Pressable>
          </View>
        ) : null}

        {empty ? (
          <View className="flex-1 justify-center gap-4 p-6">
            <View className="items-center gap-2">
              <Bot size={32} color="#94a3b8" />
              <Text className="text-center text-slate-600">
                Cho trợ lý biết dịch vụ, thời gian và địa chỉ bạn muốn. Trợ lý sẽ báo giá và chuẩn
                bị lịch nháp để bạn xác nhận.
              </Text>
            </View>
            <View className="gap-2">
              {ASSISTANT_SUGGESTIONS.map((suggestion) => (
                <Pressable
                  key={suggestion}
                  accessibilityRole="button"
                  onPress={() => void send(suggestion)}
                  className="min-h-11 justify-center rounded-2xl border border-indigo-200 bg-white px-4 py-2.5"
                >
                  <Text className="text-sm font-semibold text-indigo-700">{suggestion}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {state === 'ready' && !empty ? (
          <FlatList
            inverted
            data={newestFirst}
            extraData={cardState}
            keyExtractor={(message) => message.id}
            renderItem={({ item }) =>
              item.role === 'USER' ? (
                <ChatBubble
                  message={{ body: item.text, createdAt: item.createdAt }}
                  mine
                  tone="indigo"
                  receipt={false}
                />
              ) : (
                <View className="gap-2">
                  {!!item.text && (
                    <ChatBubble
                      message={{ body: item.text, createdAt: item.createdAt }}
                      mine={false}
                      tone="indigo"
                    />
                  )}
                  {item.cards.length > 0 && (
                    <AssistantCards
                      cards={item.cards}
                      now={now}
                      drafts={drafts}
                      asking={asking}
                      onAsk={(next) => void send(next)}
                    />
                  )}
                </View>
              )
            }
            // Danh sách đảo ngược: "header" nằm dưới cùng, ngay trên ô soạn tin.
            ListHeaderComponent={
              pending ? (
                <View className="gap-2 pt-2">
                  <ChatBubble
                    message={{ body: pending.text, createdAt: pending.createdAt }}
                    mine
                    tone="indigo"
                    receipt={false}
                  />
                  <View
                    accessibilityLiveRegion="polite"
                    className="flex-row items-center gap-2 self-start rounded-2xl border border-slate-200 bg-white px-4 py-2.5"
                  >
                    <ActivityIndicator color="#4f46e5" />
                    <Text className="text-sm text-slate-600">Trợ lý đang trả lời…</Text>
                  </View>
                </View>
              ) : undefined
            }
            contentContainerClassName="gap-3 px-4 py-3"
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

        {state === 'ready' ? (
          <ChatComposer
            value={text}
            onChangeText={setText}
            onSend={() => void send(text)}
            sending={asking}
            tone="indigo"
            placeholder="Nhắn cho trợ lý"
            maxLength={ASSISTANT_MESSAGE_MAX_LENGTH}
            accessory={
              voice.available ? (
                <VoiceInputButton
                  disabled={asking || drafts.confirming || voice.state.phase !== 'idle'}
                  onPress={voice.press}
                />
              ) : undefined
            }
          />
        ) : null}
      </KeyboardAvoidingView>

      <VoiceInputSheet
        state={voice.state}
        onStop={voice.stop}
        onRetry={voice.press}
        onCancel={voice.cancel}
        onOpenSettings={voice.openSettings}
      />
    </SafeAreaView>
  );
}
