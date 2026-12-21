/**
 * Ô nhập HC-99 cho POST /support/tickets và /messages.
 * Giữ nguyên nội dung nếu gửi thất bại.
 */
import { SUPPORT_MESSAGE_MAX_LENGTH } from '@homecare/shared';
import { Send } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native';

export function Composer({
  busy,
  draft = '',
  send,
}: {
  busy: boolean;
  draft?: string;
  send: (body: string) => Promise<boolean>;
}) {
  const [body, setBody] = useState(draft);
  async function submit() {
    if (body.trim() && (await send(body.trim()))) setBody('');
  }
  return (
    <View className="flex-row items-end gap-3 border-t border-slate-200 bg-white p-3">
      <TextInput
        accessibilityLabel="Tin nhắn hỗ trợ"
        multiline
        maxLength={SUPPORT_MESSAGE_MAX_LENGTH}
        editable={!busy}
        value={body}
        onChangeText={setBody}
        placeholder="Nhập tin nhắn…"
        className="max-h-32 min-h-12 flex-1 rounded-2xl bg-slate-100 px-4 py-3 text-base text-slate-950"
      />
      <Pressable
        accessibilityLabel="Gửi tin nhắn"
        accessibilityRole="button"
        disabled={busy || !body.trim()}
        onPress={() => void submit()}
        className="h-12 w-12 items-center justify-center rounded-full bg-indigo-600 disabled:opacity-50"
      >
        {busy ? <ActivityIndicator color="white" /> : <Send size={20} color="white" />}
      </Pressable>
    </View>
  );
}
