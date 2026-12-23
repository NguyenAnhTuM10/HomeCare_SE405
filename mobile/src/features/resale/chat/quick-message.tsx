/**
 * Ô nhắn nhanh trên chi tiết tin (spec mục 4.2): ba câu sẵn hoặc tự gõ, gửi xong mở khung chat.
 * Mở cuộc trò chuyện rồi gửi tin; bước gửi lỗi thì thử lại đúng tin đó, không mở cuộc thứ hai.
 */
import { RESALE_MESSAGE_MAX_LENGTH } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { MessageCircle } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import {
  BookingButton,
  BookingChip,
  BookingField,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import { openThread, sendMessage } from './chat-api';
import { chatErrorMessage, quickQuestions } from './chat-state';

export function QuickMessage({ listingId }: { listingId: string }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  // Giữ cuộc đã mở và mã tin để lần thử lại gửi đúng tin đó.
  const attempt = useRef<{ body: string; clientMessageId: string; threadId?: string } | null>(null);

  async function submit() {
    const text = body.trim();
    if (!text || sending.current) return;
    if (attempt.current?.body !== text) {
      attempt.current = {
        body: text,
        clientMessageId: randomUUID(),
        threadId: attempt.current?.threadId,
      };
    }
    const current = attempt.current;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      current.threadId ??= (await openThread(listingId)).id;
      await sendMessage(current.threadId, {
        clientMessageId: current.clientMessageId,
        body: text,
      });
      attempt.current = null;
      setBody('');
      router.push({ pathname: '/customer/resale/chat/[id]', params: { id: current.threadId } });
    } catch (cause) {
      setError(chatErrorMessage(cause));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <BookingPanel title="Nhắn người bán" icon={MessageCircle}>
      <View className="flex-row flex-wrap gap-2">
        {quickQuestions.map((question) => (
          <BookingChip
            key={question}
            title={question}
            selected={body === question}
            disabled={busy}
            onPress={() => setBody(question)}
          />
        ))}
      </View>
      <BookingField
        label="Tin nhắn"
        placeholder="Nhập tin nhắn…"
        multiline
        maxLength={RESALE_MESSAGE_MAX_LENGTH}
        editable={!busy}
        value={body}
        onChangeText={setBody}
      />
      {!!error && <BookingNotice message={error} error />}
      <BookingButton
        label={error ? 'Gửi lại' : 'Gửi tin nhắn'}
        variant="secondary"
        busy={busy}
        disabled={!body.trim()}
        onPress={() => void submit()}
      />
    </BookingPanel>
  );
}
