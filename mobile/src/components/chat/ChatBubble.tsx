import type { ChatMessage } from '@homecare/shared';
import { Text, View } from 'react-native';

/** Màu theo phía, như các màn hiện có: khách indigo, kỹ thuật viên sky. */
export type ChatTone = 'indigo' | 'sky';

const toneClasses = {
  indigo: { bubble: 'bg-indigo-600', meta: 'text-indigo-100' },
  sky: { bubble: 'bg-sky-600', meta: 'text-sky-100' },
} satisfies Record<ChatTone, { bubble: string; meta: string }>;

const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const timeFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
});
const dayTimeFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const dayKey = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Giờ gửi theo giờ Việt Nam; tin không phải hôm nay thì kèm ngày. */
function sentAt(iso: string): string {
  const date = new Date(iso);
  return dayKey.format(date) === dayKey.format(new Date())
    ? timeFormat.format(date)
    : dayTimeFormat.format(date);
}

/**
 * Bong bóng chat dùng chung (HC-94; màn chat với trợ lý HC-58 dùng lại). Tin của mình bên phải,
 * kèm "Đã gửi" / "Đã xem" khi `receipt` bật (chat với trợ lý không có trạng thái đã xem). Nội dung là
 * văn bản thuần: không tự nhận link, không markdown.
 */
export function ChatBubble({
  message,
  mine,
  tone,
  receipt = true,
}: {
  message: Pick<ChatMessage, 'body' | 'createdAt'> &
    Partial<Pick<ChatMessage, 'readAt' | 'masked'>>;
  mine: boolean;
  tone: ChatTone;
  receipt?: boolean;
}) {
  const colors = toneClasses[tone];
  return (
    <View className={`max-w-[80%] gap-1 ${mine ? 'items-end self-end' : 'items-start self-start'}`}>
      <View
        className={`rounded-2xl px-4 py-2.5 ${mine ? `${colors.bubble} rounded-br-md` : 'rounded-bl-md border border-slate-200 bg-white'}`}
      >
        <Text selectable className={mine ? 'text-white' : 'text-slate-950'}>
          {message.body}
        </Text>
        <Text className={`mt-1 text-right text-xs ${mine ? colors.meta : 'text-slate-500'}`}>
          {sentAt(message.createdAt)}
          {mine && receipt ? ` · ${message.readAt ? 'Đã xem' : 'Đã gửi'}` : ''}
        </Text>
      </View>
      {mine && message.masked ? (
        <Text className="text-xs text-amber-700">
          Số điện thoại hoặc liên kết trong tin đã được ẩn.
        </Text>
      ) : null}
    </View>
  );
}
