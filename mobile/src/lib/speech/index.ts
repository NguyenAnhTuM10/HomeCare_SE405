import { requireOptionalNativeModule } from 'expo';
import type {
  ExpoSpeechRecognitionErrorCode,
  ExpoSpeechRecognitionModule as SpeechModuleValue,
} from 'expo-speech-recognition';

/**
 * Nhận dạng giọng nói trên máy qua `expo-speech-recognition` (HC-96, docs/specs/voice-input-chat.md
 * mục 6). Gói này gọi `requireNativeModule` ngay khi import, nên trên Expo Go, bản web và Jest (không có
 * native module) import thẳng sẽ ném lỗi làm sập màn hình. Ở đây chỉ import kiểu, còn module lấy bằng
 * `requireOptionalNativeModule`: thiếu thì `speechAvailable()` trả `false` và màn trợ lý ẩn nút mic.
 */
type SpeechModule = typeof SpeechModuleValue;

const speech = requireOptionalNativeModule<SpeechModule>('ExpoSpeechRecognition');

/** Giọng nói tiếng Việt (spec mục 2). */
const SPEECH_LANG = 'vi-VN';
/** Chờ phiên trước báo `end` tối đa chừng này trước khi bắt đầu phiên mới. */
const PREVIOUS_SESSION_WAIT_MS = 1500;

/** Máy có nhận dạng giọng nói không (có native module và có dịch vụ nhận dạng, ví dụ app Google). */
export function speechAvailable(): boolean {
  if (!speech) return false;
  try {
    return speech.isRecognitionAvailable();
  } catch {
    return false;
  }
}

export type SpeechPermission = { granted: boolean; canAskAgain: boolean };

/**
 * Xin quyền micro (Android) hoặc micro + nhận dạng giọng nói (iOS). Đã từ chối vĩnh viễn thì hệ điều hành
 * không hỏi lại, trả ngay `granted: false, canAskAgain: false`.
 */
export async function requestSpeechPermission(): Promise<SpeechPermission> {
  if (!speech) return { granted: false, canAskAgain: false };
  const { granted, canAskAgain } = await speech.requestPermissionsAsync();
  return { granted, canAskAgain };
}

/** Kết quả của một phiên nhận dạng, mỗi phiên báo đúng một lần. */
export type SpeechOutcome =
  | { kind: 'transcript'; text: string }
  /** Quyền bị thu hồi giữa chừng (lỗi `not-allowed`). */
  | { kind: 'not-allowed' }
  /** Không nghe được gì, hoặc thư viện báo lỗi khác. */
  | { kind: 'failed' };

/** Lỗi của thư viện → kết quả; `null`: bỏ qua (`aborted` chỉ xảy ra khi chính app huỷ phiên). */
export function speechErrorOutcome(code: ExpoSpeechRecognitionErrorCode): SpeechOutcome | null {
  if (code === 'aborted') return null;
  if (code === 'not-allowed') return { kind: 'not-allowed' };
  return { kind: 'failed' };
}

export type SpeechSession = {
  /** Ngừng ghi, chờ thư viện trả kết quả cuối. */
  stop(): void;
  /** Huỷ ngay, không báo kết quả nào nữa. */
  abort(): void;
};

type ActiveSession = { settled: boolean; onOutcome: (outcome: SpeechOutcome) => void };

// Bộ nhận dạng của máy là dùng chung: tại một thời điểm chỉ có một phiên, sự kiện luôn thuộc phiên đó.
let active: ActiveSession | null = null;
let previousEnded: Promise<void> = Promise.resolve();
let markEnded: () => void = () => {};
let listening = false;

function settle(session: ActiveSession | null, outcome: SpeechOutcome) {
  if (!session || session.settled) return;
  session.settled = true;
  session.onOutcome(outcome);
}

function listen(module: SpeechModule) {
  if (listening) return;
  listening = true;
  module.addListener('result', (event) => {
    if (!event.isFinal) return;
    const text = event.results[0]?.transcript.trim() ?? '';
    settle(active, text ? { kind: 'transcript', text } : { kind: 'failed' });
  });
  module.addListener('nomatch', () => settle(active, { kind: 'failed' }));
  module.addListener('error', (event) => {
    const outcome = speechErrorOutcome(event.error);
    if (outcome) settle(active, outcome);
  });
  // `end` luôn đến sau cùng (kể cả sau lỗi hay huỷ): phiên chưa có kết quả thì coi như không nghe được.
  module.addListener('end', () => {
    const session = active;
    active = null;
    markEnded();
    settle(session, { kind: 'failed' });
  });
}

/**
 * Chờ phiên trước (vừa huỷ hoặc vừa có kết quả) báo `end`, để sự kiện đến muộn của nó không bị tính cho
 * phiên mới. Quá `PREVIOUS_SESSION_WAIT_MS` thì thôi chờ.
 */
export function speechSessionEnded(): Promise<void> {
  return Promise.race([
    previousEnded,
    new Promise<void>((resolve) => setTimeout(resolve, PREVIOUS_SESSION_WAIT_MS)),
  ]);
}

/**
 * Bắt đầu một phiên nhận dạng tiếng Việt, không liên tục: thư viện tự kết thúc khi có kết quả cuối (Android,
 * iOS 18+) hoặc sau 3 giây im lặng (iOS 17 trở xuống); gọi `stop()` để kết thúc sớm. Chế độ liên tục không
 * dùng vì Android 12 trở xuống không hỗ trợ. Gọi sau `requestSpeechPermission` và `speechSessionEnded`.
 */
export function startSpeechRecognition(onOutcome: (outcome: SpeechOutcome) => void): SpeechSession {
  if (!speech) throw new Error('Speech recognition is not available on this device');
  listen(speech);
  const session: ActiveSession = { settled: false, onOutcome };
  active = session;
  previousEnded = new Promise<void>((resolve) => {
    markEnded = resolve;
  });
  try {
    speech.start({
      lang: SPEECH_LANG,
      interimResults: false,
      continuous: false,
      maxAlternatives: 1,
      addsPunctuation: true,
    });
  } catch (error) {
    // Không bắt đầu được thì sẽ không có `end`: tự đóng phiên để phiên sau không phải chờ.
    active = null;
    markEnded();
    throw error;
  }
  return {
    stop: () => {
      if (active === session && !session.settled) speech.stop();
    },
    abort: () => {
      if (session.settled) return;
      session.settled = true;
      if (active === session) speech.abort();
    },
  };
}
