import { Mic, MicOff, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  formatVoiceSeconds,
  VOICE_INPUT_MAX_SECONDS,
  voiceInputErrorMessage,
  type VoiceInputErrorReason,
  type VoiceInputState,
} from './voice-input-state';

const PULSE_DURATION_MS = 1600;
const MIC_SIZE = 96;

const titles = {
  recording: 'Đang nghe…',
  processing: 'Đang nhận dạng…',
  error: 'Chưa nhập được giọng nói',
} as const;

/**
 * Panel ghi âm kéo lên từ đáy màn trợ lý (HC-96, docs/specs/voice-input-chat.md mục 4), cùng kiểu bottom
 * sheet với màn Thiết bị. Mở khi state máy rời `idle`, đóng khi về `idle`; chạm nền mờ, nút X hoặc Back của
 * Android đều là huỷ (`onCancel`).
 */
export function VoiceInputSheet({
  state,
  onStop,
  onRetry,
  onCancel,
  onOpenSettings,
}: {
  state: VoiceInputState;
  /** Chạm nút mic lúc đang ghi: dừng ghi, chuyển sang nhận dạng. */
  onStop: () => void;
  /** "Thử lại" / "Cho phép micro" lúc lỗi: ghi âm lại từ đầu. */
  onRetry: () => void;
  onCancel: () => void;
  /** Quyền micro bị từ chối vĩnh viễn: mở Cài đặt của máy. */
  onOpenSettings: () => void;
}) {
  const insets = useSafeAreaInsets();
  // Panel trượt xuống sau khi state đã về `idle`: giữ nội dung cuối cùng để panel không co lại giữa chừng.
  const [shown, setShown] = useState(state);
  if (state.phase !== 'idle' && state !== shown) setShown(state);
  const content = state.phase === 'idle' ? shown : state;
  const { phase } = content;

  return (
    <Modal
      visible={state.phase !== 'idle'}
      transparent
      animationType="slide"
      onRequestClose={onCancel}
    >
      <View className="flex-1 justify-end bg-slate-950/40">
        <Pressable accessibilityLabel="Đóng" className="flex-1" onPress={onCancel} />
        <View
          className="rounded-t-3xl bg-white px-5 pt-3"
          style={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          <View className="h-1 w-10 self-center rounded-full bg-slate-200" />
          <View className="mt-2 flex-row items-center justify-between gap-4">
            <Text accessibilityRole="header" className="text-lg font-bold text-slate-950">
              {phase === 'idle' ? '' : titles[phase]}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đóng"
              onPress={onCancel}
              className="rounded-full p-2 active:bg-slate-100"
            >
              <X size={22} color="#475569" />
            </Pressable>
          </View>

          <View className="items-center gap-3 pb-4 pt-6">
            {content.phase === 'recording' ? (
              <Recording elapsedSeconds={content.elapsedSeconds} onStop={onStop} />
            ) : content.phase === 'processing' ? (
              <Processing />
            ) : content.phase === 'error' ? (
              <Failure reason={content.reason} onRetry={onRetry} onOpenSettings={onOpenSettings} />
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Recording({ elapsedSeconds, onStop }: { elapsedSeconds: number; onStop: () => void }) {
  return (
    <>
      <View className="h-40 w-40 items-center justify-center">
        <PulseRing delayMs={0} />
        <PulseRing delayMs={PULSE_DURATION_MS / 2} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dừng ghi âm"
          onPress={onStop}
          className="items-center justify-center rounded-full bg-rose-600 active:bg-rose-700"
          style={{ width: MIC_SIZE, height: MIC_SIZE }}
        >
          <Mic size={40} color="#ffffff" />
        </Pressable>
      </View>
      <Text
        accessibilityLabel={`Đã ghi ${elapsedSeconds} giây`}
        className="text-3xl font-semibold text-slate-950"
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {formatVoiceSeconds(elapsedSeconds)}
      </Text>
      <Text className="text-center text-sm text-slate-500">
        Chạm vào micro để dừng · tự dừng sau {formatVoiceSeconds(VOICE_INPUT_MAX_SECONDS)}
      </Text>
    </>
  );
}

function Processing() {
  return (
    <>
      <View className="h-40 w-40 items-center justify-center">
        <View
          className="items-center justify-center rounded-full bg-indigo-50"
          style={{ width: MIC_SIZE, height: MIC_SIZE }}
        >
          <ActivityIndicator size="large" color="#4f46e5" />
        </View>
      </View>
      <Text className="text-center text-sm text-slate-500">Đang chuyển giọng nói thành chữ…</Text>
    </>
  );
}

function Failure({
  reason,
  onRetry,
  onOpenSettings,
}: {
  reason: VoiceInputErrorReason;
  onRetry: () => void;
  onOpenSettings: () => void;
}) {
  const action =
    reason === 'permission-blocked'
      ? { label: 'Mở cài đặt', onPress: onOpenSettings }
      : { label: reason === 'permission-denied' ? 'Cho phép micro' : 'Thử lại', onPress: onRetry };
  return (
    <>
      <View className="h-40 w-40 items-center justify-center">
        <View
          className="items-center justify-center rounded-full bg-rose-50"
          style={{ width: MIC_SIZE, height: MIC_SIZE }}
        >
          <MicOff size={40} color="#e11d48" />
        </View>
      </View>
      <Text accessibilityRole="alert" className="text-center text-base text-slate-800">
        {voiceInputErrorMessage(reason)}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={action.onPress}
        className="mt-1 rounded-full bg-indigo-600 px-6 py-3 active:bg-indigo-700"
      >
        <Text className="font-semibold text-white">{action.label}</Text>
      </Pressable>
    </>
  );
}

/** Vòng sóng lan ra quanh nút mic khi đang ghi; hai vòng lệch nửa nhịp để sóng liên tục. */
function PulseRing({ delayMs }: { delayMs: number }) {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: PULSE_DURATION_MS,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    );
    const start = setTimeout(() => loop.start(), delayMs);
    return () => {
      clearTimeout(start);
      loop.stop();
    };
  }, [delayMs, progress]);

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: MIC_SIZE,
        height: MIC_SIZE,
        borderRadius: MIC_SIZE / 2,
        backgroundColor: '#f43f5e',
        opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }),
        transform: [
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 1.65] }) },
        ],
      }}
    />
  );
}
