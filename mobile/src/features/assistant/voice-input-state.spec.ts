import {
  appendTranscript,
  canStartVoiceInput,
  formatVoiceSeconds,
  IDLE_VOICE_INPUT_STATE,
  VOICE_INPUT_MAX_SECONDS,
  voiceInputErrorMessage,
  voiceInputReducer,
  type VoiceInputErrorReason,
  type VoiceInputEvent,
  type VoiceInputState,
} from './voice-input-state';

const recording = (elapsedSeconds = 0): VoiceInputState => ({ phase: 'recording', elapsedSeconds });
const processing: VoiceInputState = { phase: 'processing' };
const failed = (reason: VoiceInputErrorReason): VoiceInputState => ({ phase: 'error', reason });

/** HC-96: chạy lần lượt các sự kiện từ `start`, như hook dispatch từng cái một. */
function run(start: VoiceInputState, ...events: VoiceInputEvent[]): VoiceInputState {
  return events.reduce(voiceInputReducer, start);
}

describe('voiceInputReducer', () => {
  it('records from idle and stops early into processing when the mic is pressed again', () => {
    expect(run(IDLE_VOICE_INPUT_STATE, { type: 'PRESS_MIC' })).toEqual(recording(0));
    expect(run(recording(5), { type: 'STOP_PRESSED' })).toEqual(processing);
  });

  it('counts up each second and stops by itself at the recording limit', () => {
    expect(run(recording(0), { type: 'TICK' }, { type: 'TICK' })).toEqual(recording(2));
    const ticks = Array.from({ length: VOICE_INPUT_MAX_SECONDS }, (): VoiceInputEvent => ({
      type: 'TICK',
    }));
    expect(run(recording(0), ...ticks.slice(1))).toEqual(recording(VOICE_INPUT_MAX_SECONDS - 1));
    expect(run(recording(0), ...ticks)).toEqual(processing);
  });

  it('closes the panel on a transcript, also when the library ends by itself while recording', () => {
    expect(run(processing, { type: 'RECOGNITION_SUCCESS' })).toEqual(IDLE_VOICE_INPUT_STATE);
    expect(run(recording(3), { type: 'RECOGNITION_SUCCESS' })).toEqual(IDLE_VOICE_INPUT_STATE);
  });

  it('shows "not heard" when recognition fails, while recording or processing', () => {
    expect(run(processing, { type: 'RECOGNITION_FAILED' })).toEqual(failed('recognition-failed'));
    expect(run(recording(1), { type: 'RECOGNITION_FAILED' })).toEqual(failed('recognition-failed'));
  });

  it('times out only while processing', () => {
    expect(run(processing, { type: 'PROCESSING_TIMEOUT' })).toEqual(failed('timeout'));
    expect(run(recording(4), { type: 'PROCESSING_TIMEOUT' })).toEqual(recording(4));
  });

  it('ignores events that do not fit the current phase', () => {
    expect(run(processing, { type: 'STOP_PRESSED' })).toEqual(processing);
    expect(run(processing, { type: 'PRESS_MIC' })).toEqual(processing);
    expect(run(processing, { type: 'TICK' })).toEqual(processing);
    expect(run(IDLE_VOICE_INPUT_STATE, { type: 'RECOGNITION_SUCCESS' })).toBe(
      IDLE_VOICE_INPUT_STATE,
    );
    expect(run(IDLE_VOICE_INPUT_STATE, { type: 'RECOGNITION_FAILED' })).toBe(
      IDLE_VOICE_INPUT_STATE,
    );
  });

  it('cancels from every phase back to idle', () => {
    for (const state of [recording(7), processing, failed('timeout'), IDLE_VOICE_INPUT_STATE]) {
      expect(run(state, { type: 'CANCEL' })).toEqual(IDLE_VOICE_INPUT_STATE);
    }
  });
});

// Bị từ chối quyền micro (spec mục 4: "Cho phép micro" / "Mở cài đặt")
describe('mic permission denied', () => {
  it('asks again with "Cho phép micro" while the OS can still ask', () => {
    const state = run(IDLE_VOICE_INPUT_STATE, { type: 'PERMISSION_DENIED', canAskAgain: true });
    expect(state).toEqual(failed('permission-denied'));
    expect(canStartVoiceInput(state)).toBe(true);
    expect(run(state, { type: 'PRESS_MIC' })).toEqual(recording(0));
  });

  it('only offers Settings once the OS no longer asks', () => {
    const state = run(IDLE_VOICE_INPUT_STATE, { type: 'PERMISSION_DENIED', canAskAgain: false });
    expect(state).toEqual(failed('permission-blocked'));
    expect(canStartVoiceInput(state)).toBe(false);
    expect(run(state, { type: 'PRESS_MIC' })).toBe(state);
  });

  it('turns a retry that is denied again into the blocked state', () => {
    expect(
      run(failed('permission-denied'), { type: 'PERMISSION_DENIED', canAskAgain: false }),
    ).toEqual(failed('permission-blocked'));
  });

  it('stops recording when the permission is revoked mid-session', () => {
    expect(run(recording(2), { type: 'PERMISSION_DENIED', canAskAgain: false })).toEqual(
      failed('permission-blocked'),
    );
  });
});

// Lỗi nhận dạng giọng nói (spec mục 4: "Không nghe rõ" / "Không thể xác định")
describe('speech recognition errors', () => {
  it('lets the user retry with the mic after "not heard" and after a timeout', () => {
    for (const reason of ['recognition-failed', 'timeout'] as const) {
      expect(canStartVoiceInput(failed(reason))).toBe(true);
      expect(run(failed(reason), { type: 'PRESS_MIC' })).toEqual(recording(0));
    }
  });

  it('runs a full failed attempt and a successful retry', () => {
    const afterTimeout = run(
      IDLE_VOICE_INPUT_STATE,
      { type: 'PRESS_MIC' },
      { type: 'TICK' },
      { type: 'STOP_PRESSED' },
      { type: 'PROCESSING_TIMEOUT' },
    );
    expect(afterTimeout).toEqual(failed('timeout'));
    expect(
      run(
        afterTimeout,
        { type: 'PRESS_MIC' },
        { type: 'STOP_PRESSED' },
        { type: 'RECOGNITION_SUCCESS' },
      ),
    ).toEqual(IDLE_VOICE_INPUT_STATE);
  });
});

describe('voiceInputErrorMessage', () => {
  it('has one message per cause, shared by both permission states', () => {
    expect(voiceInputErrorMessage('permission-denied')).toBe(
      'Cần quyền micro để nhập bằng giọng nói.',
    );
    expect(voiceInputErrorMessage('permission-blocked')).toBe(
      voiceInputErrorMessage('permission-denied'),
    );
    expect(voiceInputErrorMessage('recognition-failed')).toBe('Không nghe rõ, vui lòng thử lại.');
    expect(voiceInputErrorMessage('timeout')).toBe(
      'Không thể xác định giọng nói, vui lòng thử lại.',
    );
  });
});

describe('appendTranscript', () => {
  it('fills an empty composer with the trimmed transcript', () => {
    expect(appendTranscript('', '  đặt vệ sinh máy lạnh  ', 1000)).toBe('đặt vệ sinh máy lạnh');
  });

  it('appends after the typed text with exactly one space', () => {
    expect(appendTranscript('Cho tôi hỏi', 'sáng thứ 7 ở nhà', 1000)).toBe(
      'Cho tôi hỏi sáng thứ 7 ở nhà',
    );
    expect(appendTranscript('Cho tôi hỏi  \n', 'sáng thứ 7', 1000)).toBe('Cho tôi hỏi sáng thứ 7');
  });

  it('keeps the composer unchanged when the transcript is blank', () => {
    expect(appendTranscript('đang gõ dở ', '   ', 1000)).toBe('đang gõ dở ');
  });

  it('cuts the result to the composer limit', () => {
    expect(appendTranscript('abcdefgh', 'xyz', 10)).toBe('abcdefgh x');
    expect(appendTranscript('', 'x'.repeat(20), 10)).toHaveLength(10);
  });
});

describe('formatVoiceSeconds', () => {
  it('formats the recording clock as mm:ss', () => {
    expect(formatVoiceSeconds(0)).toBe('00:00');
    expect(formatVoiceSeconds(7)).toBe('00:07');
    expect(formatVoiceSeconds(VOICE_INPUT_MAX_SECONDS)).toBe('00:20');
    expect(formatVoiceSeconds(75)).toBe('01:15');
    expect(formatVoiceSeconds(7.9)).toBe('00:07');
    expect(formatVoiceSeconds(-1)).toBe('00:00');
  });
});
