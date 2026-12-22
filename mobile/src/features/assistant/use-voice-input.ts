import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Linking } from 'react-native';
import {
  requestSpeechPermission,
  speechAvailable,
  speechSessionEnded,
  startSpeechRecognition,
  type SpeechOutcome,
  type SpeechSession,
} from '@/lib/speech';
import {
  IDLE_VOICE_INPUT_STATE,
  VOICE_INPUT_WAIT_TIME_SECONDS,
  voiceInputReducer,
  type VoiceInputEvent,
  type VoiceInputState,
} from './voice-input-state';

/**
 * Hook điều khiển nhập bằng giọng nói ở màn trợ lý (HC-96, docs/specs/voice-input-chat.md): xin quyền
 * micro, chạy một phiên nhận dạng tiếng Việt qua `@/lib/speech`, đồng hồ ghi âm 20 giây và hạn chờ kết quả
 * (WAIT_TIME). Chữ nhận được trả qua `onTranscript`; chèn vào ô soạn là việc của màn hình (spec mục 3
 * bước 4), hook không đụng tới ô soạn hay hàm gửi tin.
 *
 * `available` là `false` khi máy không nhận dạng được (Expo Go, máy không có dịch vụ nhận dạng): màn hình
 * ẩn nút mic.
 */
export function useVoiceInput({ onTranscript }: { onTranscript?: (text: string) => void } = {}) {
  const [available] = useState(speechAvailable);
  const [state, setState] = useState<VoiceInputState>(IDLE_VOICE_INPUT_STATE);
  const session = useRef<SpeechSession | null>(null);
  const starting = useRef(false);
  // Tăng mỗi lần huỷ (X, hết WAIT_TIME, rời màn): `start()` đang chờ hộp thoại quyền hay chờ phiên trước
  // kết thúc thấy số đổi thì thôi, không mở lại panel hay bật micro sau khi khách đã huỷ.
  const generation = useRef(0);
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  const dispatch = useCallback((event: VoiceInputEvent) => {
    setState((current) => voiceInputReducer(current, event));
  }, []);

  // Huỷ phiên đang chạy và lần bắt đầu đang chờ (nếu có): thư viện không báo kết quả nào của phiên đó nữa.
  const abortSession = useCallback(() => {
    generation.current += 1;
    session.current?.abort();
    session.current = null;
  }, []);

  // Đồng hồ ghi âm: mỗi giây một nhịp, tự dừng khi rời `recording` (đủ 20 giây thì state máy tự chuyển).
  useEffect(() => {
    if (state.phase !== 'recording') return;
    const timer = setInterval(() => dispatch({ type: 'TICK' }), 1000);
    return () => clearInterval(timer);
  }, [state.phase, dispatch]);

  // Vào `processing` (khách bấm dừng hoặc đủ 20 giây): ngừng ghi, chờ thư viện trả kết quả cuối.
  // Rào WAIT_TIME: quá hạn thì huỷ phiên và báo lỗi `timeout`, kết quả đến muộn bị bỏ.
  useEffect(() => {
    if (state.phase !== 'processing') return;
    session.current?.stop();
    const timer = setTimeout(() => {
      abortSession();
      dispatch({ type: 'PROCESSING_TIMEOUT' });
    }, VOICE_INPUT_WAIT_TIME_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [state.phase, dispatch, abortSession]);

  // Rời màn trợ lý giữa chừng: tắt micro.
  useEffect(() => abortSession, [abortSession]);

  const handleOutcome = useCallback(
    (outcome: SpeechOutcome) => {
      session.current = null;
      if (outcome.kind === 'transcript') {
        onTranscriptRef.current?.(outcome.text);
        dispatch({ type: 'RECOGNITION_SUCCESS' });
      } else if (outcome.kind === 'not-allowed') {
        // Vừa xin quyền xong mà vẫn bị chặn: hệ điều hành sẽ không hỏi lại, phải vào Cài đặt.
        dispatch({ type: 'PERMISSION_DENIED', canAskAgain: false });
      } else {
        dispatch({ type: 'RECOGNITION_FAILED' });
      }
    },
    [dispatch],
  );

  const start = useCallback(async () => {
    const attempt = generation.current;
    // Panel ghi âm che ô soạn; đóng bàn phím để panel không bị bàn phím đè.
    Keyboard.dismiss();
    const permission = await requestSpeechPermission();
    if (generation.current !== attempt) return;
    if (!permission.granted) {
      dispatch({ type: 'PERMISSION_DENIED', canAskAgain: permission.canAskAgain });
      return;
    }
    await speechSessionEnded();
    if (generation.current !== attempt) return;
    dispatch({ type: 'PRESS_MIC' });
    try {
      session.current = startSpeechRecognition(handleOutcome);
    } catch {
      // Hiếm: thư viện không bắt đầu được phiên (đã ở `recording` nên báo như không nhận dạng được).
      session.current = null;
      dispatch({ type: 'RECOGNITION_FAILED' });
    }
  }, [dispatch, handleOutcome]);

  /** Nút mic trong thanh soạn, "Thử lại" và "Cho phép micro" trong panel. */
  const press = useCallback(() => {
    // Xin quyền là bất đồng bộ: chặn bấm lần hai trong lúc hộp thoại quyền đang mở.
    if (!available || starting.current) return;
    starting.current = true;
    start()
      .catch(() => dispatch({ type: 'RECOGNITION_FAILED' }))
      .finally(() => {
        starting.current = false;
      });
  }, [available, start, dispatch]);

  /** Chạm nút mic trong panel lúc đang ghi. */
  const stop = useCallback(() => dispatch({ type: 'STOP_PRESSED' }), [dispatch]);

  /** Nút X, chạm nền mờ, Back của Android. */
  const cancel = useCallback(() => {
    abortSession();
    dispatch({ type: 'CANCEL' });
  }, [abortSession, dispatch]);

  // Mở Cài đặt là API chung của hệ điều hành, giống `capture.tsx` (quyền camera).
  const openSettings = useCallback(() => {
    void Linking.openSettings();
  }, []);

  return { available, state, press, stop, cancel, openSettings };
}
