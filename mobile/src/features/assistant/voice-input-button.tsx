import { Mic } from 'lucide-react-native';
import { Pressable } from 'react-native';

/**
 * Nút mic trong thanh soạn tin của màn trợ lý (HC-96, docs/specs/voice-input-chat.md): chỉ có icon, nằm
 * trên nền trắng của thanh, truyền vào `ChatComposer` qua `accessory`. Bấm để mở panel ghi âm
 * (`VoiceInputSheet`); trong lúc panel mở, mọi thao tác ghi âm nằm ở panel.
 */
export function VoiceInputButton({
  disabled,
  onPress,
}: {
  /** Khóa khi đang chờ trợ lý trả lời, đang xác nhận lịch nháp, hoặc panel ghi âm đang mở. */
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Nhập bằng giọng nói"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      className={`h-11 w-11 items-center justify-center rounded-full active:bg-slate-100 ${disabled ? 'opacity-40' : ''}`}
    >
      <Mic size={22} color="#4f46e5" />
    </Pressable>
  );
}
