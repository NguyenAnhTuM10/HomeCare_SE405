import { CHAT_MESSAGE_MAX_LENGTH } from '@homecare/shared';
import { Send } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native';
import type { ChatTone } from './ChatBubble';

const sendClasses = { indigo: 'bg-indigo-600', sky: 'bg-sky-600' } satisfies Record<
  ChatTone,
  string
>;

/**
 * Ô soạn tin dùng chung (HC-94; HC-58 dùng lại). Ô nhập luôn cho gõ (khóa ô nhập trên Android làm
 * đóng bàn phím sau mỗi lần gửi); chỉ nút gửi bị khóa khi đang gửi hoặc nội dung rỗng.
 */
export function ChatComposer({
  value,
  onChangeText,
  onSend,
  sending,
  tone,
  placeholder = 'Nhập tin nhắn',
  maxLength = CHAT_MESSAGE_MAX_LENGTH,
  accessory,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  sending: boolean;
  tone: ChatTone;
  placeholder?: string;
  /** Mặc định giới hạn của chat khách–thợ; màn trợ lý truyền giới hạn của trợ lý. */
  maxLength?: number;
  /** Nút phụ giữa ô nhập và nút gửi (HC-96: nút mic của màn trợ lý). Chat khách–thợ không truyền. */
  accessory?: ReactNode;
}) {
  const disabled = sending || !value.trim();
  return (
    <View className="flex-row items-end gap-2 border-t border-slate-200 bg-white px-3 py-2">
      <TextInput
        accessibilityLabel="Nội dung tin nhắn"
        value={value}
        onChangeText={onChangeText}
        maxLength={maxLength}
        multiline
        placeholder={placeholder}
        placeholderTextColor="#64748b"
        className="max-h-32 min-h-11 flex-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-slate-950"
      />
      {accessory}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Gửi tin nhắn"
        accessibilityState={{ disabled, busy: sending }}
        disabled={disabled}
        onPress={onSend}
        className={`h-11 w-11 items-center justify-center rounded-full ${sendClasses[tone]} ${disabled ? 'opacity-40' : ''}`}
      >
        {sending ? <ActivityIndicator color="#ffffff" /> : <Send size={20} color="#ffffff" />}
      </Pressable>
    </View>
  );
}
