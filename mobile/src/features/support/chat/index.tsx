/**
 * Màn chat hỗ trợ HC-99 từ Hồ sơ hoặc lịch.
 * GET /support/tickets trước khi cho phép tạo ticket bằng tin đầu tiên.
 */
import type { SupportTicket } from '@homecare/shared';
import { useLocalSearchParams } from 'expo-router';
import { Headset } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Focused, leaveSupport, SupportScreen } from '../screen';
import { createTicket, findTicket } from './api';
import { Composer } from './composer';
import { Conversation } from './conversation';

export default function SupportChat() {
  const { bookingId = '' } = useLocalSearchParams<{ bookingId?: string }>();
  return (
    <Focused>
      <Chat key={bookingId} bookingId={bookingId} />
    </Focused>
  );
}
function Chat({ bookingId }: { bookingId: string }) {
  const [ticket, setTicket] = useState<SupportTicket | null>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const creating = useRef(false);
  const failedMessage = useRef('');
  const [draft, setDraft] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setTicket(undefined);
    void findTicket(bookingId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setTicket(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Không tải được yêu cầu hỗ trợ.');
      });
    return () => controller.abort();
  }, [bookingId, revision]);
  function reload() {
    failedMessage.current = '';
    setDraft('');
    setRevision((value) => value + 1);
  }

  async function create(body: string) {
    if (creating.current) return false;
    creating.current = true;
    setBusy(true);
    setError('');
    try {
      // POST tạo ticket có thể đã thành công dù mất phản hồi. Kiểm tra lại
      // trước khi thử lần nữa và giữ bản nháp nếu khách vừa sửa tin đầu.
      if (failedMessage.current) {
        const existing = await findTicket(bookingId);
        if (existing) {
          setDraft(body === failedMessage.current ? '' : body);
          setTicket(existing);
          return true;
        }
      }
      failedMessage.current = body;
      setTicket(await createTicket(body, bookingId));
      return true;
    } catch {
      setError('Không mở được yêu cầu. Hãy kiểm tra kết nối và thử lại.');
      return false;
    } finally {
      creating.current = false;
      setBusy(false);
    }
  }
  return (
    <SupportScreen
      title={bookingId ? 'Hỗ trợ lịch hẹn' : 'Chat hỗ trợ'}
      back={() => leaveSupport(bookingId)}
    >
      {ticket ? (
        <Conversation key={ticket.id} initial={ticket} restart={reload} draft={draft} />
      ) : (
        <>
          <View className="flex-1 items-center justify-center gap-3 px-6">
            {ticket === undefined ? (
              !error && <ActivityIndicator />
            ) : (
              <>
                <Headset color="#4338ca" size={36} />
                <Text className="text-center text-lg font-bold text-slate-950">
                  Bạn cần hỗ trợ gì?
                </Text>
                <Text className="text-center leading-6 text-slate-600">
                  {bookingId
                    ? 'Tin nhắn đầu tiên sẽ mở yêu cầu hỗ trợ cho lịch này.'
                    : 'Gửi tin nhắn đầu tiên để bắt đầu trò chuyện với HomeCare.'}
                </Text>
              </>
            )}
            {!!error && (
              <Text accessibilityRole="alert" className="text-center text-rose-700">
                {error}
              </Text>
            )}
            {!!error && ticket === undefined && (
              <Pressable accessibilityRole="button" className="p-4" onPress={reload}>
                <Text className="font-semibold text-indigo-700">Tải lại</Text>
              </Pressable>
            )}
          </View>
          {ticket === null && <Composer busy={busy} send={create} />}
        </>
      )}
    </SupportScreen>
  );
}
