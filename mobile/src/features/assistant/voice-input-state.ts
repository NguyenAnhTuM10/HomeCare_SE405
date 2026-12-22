/**
 * State máy của nhập bằng giọng nói trên màn trợ lý (HC-96, docs/specs/voice-input-chat.md).
 * Tách khỏi React để test bằng Jest, như `assistant-state.ts`; nối với thư viện STT ở `use-voice-input.ts`.
 */

/** Ghi âm tự dừng sau chừng này giây (spec mục 3, quyết định #4). */
export const VOICE_INPUT_MAX_SECONDS = 20;

/**
 * WAIT_TIME: chờ thư viện STT trả kết quả tối đa chừng này giây sau khi dừng ghi; quá hạn thì báo
 * "Không thể xác định" thay vì quay mãi (spec mục 4).
 */
export const VOICE_INPUT_WAIT_TIME_SECONDS = 10;

export type VoiceInputErrorReason =
  | 'permission-denied'
  /** Từ chối vĩnh viễn (`canAskAgain === false`): phải mở Cài đặt, hỏi lại không còn tác dụng. */
  | 'permission-blocked'
  /** Thư viện STT không ra chữ (im lặng, nói quá nhỏ) hoặc báo lỗi. */
  | 'recognition-failed'
  /** Quá `VOICE_INPUT_WAIT_TIME_SECONDS` mà chưa có kết quả. */
  | 'timeout';

export type VoiceInputState =
  | { phase: 'idle' }
  | { phase: 'recording'; elapsedSeconds: number }
  | { phase: 'processing' }
  | { phase: 'error'; reason: VoiceInputErrorReason };

export const IDLE_VOICE_INPUT_STATE: VoiceInputState = { phase: 'idle' };

export type VoiceInputEvent =
  /** Đã có quyền, bắt đầu ghi: từ `idle`, hoặc "Thử lại" / "Cho phép micro" lúc `error` (trừ `permission-blocked`). */
  | { type: 'PRESS_MIC' }
  /** Xin quyền bị từ chối, hoặc thư viện báo mất quyền giữa chừng (`not-allowed`). */
  | { type: 'PERMISSION_DENIED'; canAskAgain: boolean }
  /** Mỗi giây một lần trong lúc `recording`. */
  | { type: 'TICK' }
  /** Bấm nút mic trong panel lúc đang `recording` để dừng ghi. */
  | { type: 'STOP_PRESSED' }
  /**
   * Thư viện STT trả chữ; nội dung chữ không thuộc state máy này (xem `onTranscript` của hook). Có thể đến
   * ngay lúc `recording`: thư viện tự kết thúc khi khách nói xong.
   */
  | { type: 'RECOGNITION_SUCCESS' }
  /** Thư viện STT không ra chữ, hoặc báo lỗi (cũng có thể đến lúc `recording`). */
  | { type: 'RECOGNITION_FAILED' }
  /** Hết WAIT_TIME lúc `processing` mà chưa có kết quả. */
  | { type: 'PROCESSING_TIMEOUT' }
  /** Đóng panel (nút X, chạm nền mờ, nút Back của Android): bỏ phần đang ghi/đang xử lý. */
  | { type: 'CANCEL' };

/** Bắt đầu ghi âm được không (`PRESS_MIC` có tác dụng không). */
export function canStartVoiceInput(state: VoiceInputState): boolean {
  return (
    state.phase === 'idle' || (state.phase === 'error' && state.reason !== 'permission-blocked')
  );
}

/** Đang có phiên nhận dạng chạy (đang ghi hoặc đang chờ kết quả). */
function isListening(state: VoiceInputState): boolean {
  return state.phase === 'recording' || state.phase === 'processing';
}

/**
 * Một bước chuyển trạng thái (spec mục 3 "Luồng người dùng"). Event không hợp với trạng thái hiện tại bị
 * bỏ qua, trả nguyên state cũ — ví dụ `STOP_PRESSED` lúc đang `processing`, hoặc `PRESS_MIC` lúc bị từ
 * chối quyền vĩnh viễn (phải mở Cài đặt, không hỏi lại được).
 */
export function voiceInputReducer(state: VoiceInputState, event: VoiceInputEvent): VoiceInputState {
  switch (event.type) {
    case 'PRESS_MIC':
      return canStartVoiceInput(state) ? { phase: 'recording', elapsedSeconds: 0 } : state;
    case 'PERMISSION_DENIED':
      return {
        phase: 'error',
        reason: event.canAskAgain ? 'permission-denied' : 'permission-blocked',
      };
    case 'TICK': {
      if (state.phase !== 'recording') return state;
      const elapsedSeconds = state.elapsedSeconds + 1;
      // Hết giờ: tự chuyển sang xử lý, giống bấm dừng.
      return elapsedSeconds >= VOICE_INPUT_MAX_SECONDS
        ? { phase: 'processing' }
        : { phase: 'recording', elapsedSeconds };
    }
    case 'STOP_PRESSED':
      return state.phase === 'recording' ? { phase: 'processing' } : state;
    case 'RECOGNITION_SUCCESS':
      return isListening(state) ? IDLE_VOICE_INPUT_STATE : state;
    case 'RECOGNITION_FAILED':
      return isListening(state) ? { phase: 'error', reason: 'recognition-failed' } : state;
    case 'PROCESSING_TIMEOUT':
      return state.phase === 'processing' ? { phase: 'error', reason: 'timeout' } : state;
    case 'CANCEL':
      return IDLE_VOICE_INPUT_STATE;
    default:
      return state;
  }
}

/**
 * Chèn câu vừa nói vào ô soạn (spec mục 3 bước 4): nối vào cuối chữ đang gõ dở, cách một dấu cách; cắt theo
 * giới hạn độ dài của ô soạn. Không gửi — khách tự xem lại rồi bấm Gửi.
 */
export function appendTranscript(current: string, transcript: string, maxLength: number): string {
  const spoken = transcript.trim();
  if (!spoken) return current;
  const typed = current.trimEnd();
  return (typed ? `${typed} ${spoken}` : spoken).slice(0, maxLength);
}

/** Đồng hồ trong panel ghi âm, dạng `00:07`. */
export function formatVoiceSeconds(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  return `${String(minutes).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

/** Nội dung lỗi trong panel (spec mục 4, bảng "Nội dung lỗi theo nguyên nhân"). */
export function voiceInputErrorMessage(reason: VoiceInputErrorReason): string {
  switch (reason) {
    case 'permission-denied':
    case 'permission-blocked':
      return 'Cần quyền micro để nhập bằng giọng nói.';
    case 'recognition-failed':
      return 'Không nghe rõ, vui lòng thử lại.';
    case 'timeout':
      return 'Không thể xác định giọng nói, vui lòng thử lại.';
  }
}
