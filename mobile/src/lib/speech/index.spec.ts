/// <reference types="jest" />
import type { SpeechOutcome } from './index';

type Listener = (event: unknown) => void;

/** Native module giả của `expo-speech-recognition`: ghi lại lời gọi, phát sự kiện như máy thật. */
function fakeNative() {
  const listeners = new Map<string, Listener[]>();
  const native = {
    isRecognitionAvailable: jest.fn(() => true),
    requestPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
    addListener: jest.fn((name: string, listener: Listener) => {
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
      return { remove: jest.fn() };
    }),
    start: jest.fn(),
    stop: jest.fn(),
    abort: jest.fn(),
  };
  const emit = (name: string, event: unknown = null) =>
    listeners.get(name)?.forEach((listener) => listener(event));
  return { native, emit };
}

/** Nạp lại `lib/speech` với native module cho trước (`null`: như Expo Go), vì module đọc nó khi import. */
async function load(native: object | null) {
  let speech!: typeof import('./index');
  await jest.isolateModulesAsync(async () => {
    jest.doMock('expo', () => ({ requireOptionalNativeModule: () => native }));
    speech = await import('./index');
  });
  return speech;
}

const finalResult = (transcript: string) => ({ isFinal: true, results: [{ transcript }] });

describe('without the native module (Expo Go, web)', () => {
  it('reports speech as unavailable and permission as not grantable', async () => {
    const speech = await load(null);
    expect(speech.speechAvailable()).toBe(false);
    await expect(speech.requestSpeechPermission()).resolves.toEqual({
      granted: false,
      canAskAgain: false,
    });
    expect(() => speech.startSpeechRecognition(jest.fn())).toThrow();
  });
});

describe('speechAvailable', () => {
  it('follows isRecognitionAvailable, and is false when the check throws', async () => {
    const { native } = fakeNative();
    const speech = await load(native);
    expect(speech.speechAvailable()).toBe(true);
    native.isRecognitionAvailable.mockReturnValue(false);
    expect(speech.speechAvailable()).toBe(false);
    native.isRecognitionAvailable.mockImplementation(() => {
      throw new Error('no service');
    });
    expect(speech.speechAvailable()).toBe(false);
  });
});

describe('requestSpeechPermission', () => {
  it('passes on granted and canAskAgain from the OS', async () => {
    const { native } = fakeNative();
    native.requestPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
    const speech = await load(native);
    await expect(speech.requestSpeechPermission()).resolves.toEqual({
      granted: false,
      canAskAgain: false,
    });
  });
});

describe('speechErrorOutcome', () => {
  it('ignores aborted, maps not-allowed, and treats every other code as failed', async () => {
    const speech = await load(fakeNative().native);
    expect(speech.speechErrorOutcome('aborted')).toBeNull();
    expect(speech.speechErrorOutcome('not-allowed')).toEqual({ kind: 'not-allowed' });
    for (const code of ['no-speech', 'speech-timeout', 'network', 'busy', 'unknown'] as const) {
      expect(speech.speechErrorOutcome(code)).toEqual({ kind: 'failed' });
    }
  });
});

describe('startSpeechRecognition', () => {
  // `speechSessionEnded` chờ tối đa 1,5 giây bằng setTimeout: timer giả để Jest không giữ tiến trình lại.
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('starts one non-continuous Vietnamese session', async () => {
    const { native } = fakeNative();
    const speech = await load(native);
    speech.startSpeechRecognition(jest.fn());
    expect(native.start).toHaveBeenCalledWith({
      lang: 'vi-VN',
      interimResults: false,
      continuous: false,
      maxAlternatives: 1,
      addsPunctuation: true,
    });
  });

  it('reports the trimmed final transcript once, ignoring interim results and the later end', async () => {
    const { native, emit } = fakeNative();
    const speech = await load(native);
    const onOutcome = jest.fn<void, [SpeechOutcome]>();
    speech.startSpeechRecognition(onOutcome);
    emit('result', { isFinal: false, results: [{ transcript: 'đặt' }] });
    emit('result', finalResult('  đặt vệ sinh máy lạnh  '));
    emit('end');
    expect(onOutcome.mock.calls).toEqual([[{ kind: 'transcript', text: 'đặt vệ sinh máy lạnh' }]]);
  });

  it('reports failed for an empty final transcript, nomatch, or an end without a result', async () => {
    for (const events of [[['result', finalResult('   ')]], [['nomatch']], [['end']]] as const) {
      const { native, emit } = fakeNative();
      const speech = await load(native);
      const onOutcome = jest.fn<void, [SpeechOutcome]>();
      speech.startSpeechRecognition(onOutcome);
      for (const [name, event] of events) emit(name, event);
      emit('end');
      expect(onOutcome.mock.calls).toEqual([[{ kind: 'failed' }]]);
    }
  });

  it('reports one outcome when an error is followed by end', async () => {
    const { native, emit } = fakeNative();
    const speech = await load(native);
    const onOutcome = jest.fn<void, [SpeechOutcome]>();
    speech.startSpeechRecognition(onOutcome);
    emit('error', { error: 'no-speech', message: '' });
    emit('end');
    expect(onOutcome.mock.calls).toEqual([[{ kind: 'failed' }]]);
  });

  it('reports not-allowed when the permission is revoked mid-session', async () => {
    const { native, emit } = fakeNative();
    const speech = await load(native);
    const onOutcome = jest.fn<void, [SpeechOutcome]>();
    speech.startSpeechRecognition(onOutcome);
    emit('error', { error: 'not-allowed', message: '' });
    emit('end');
    expect(onOutcome.mock.calls).toEqual([[{ kind: 'not-allowed' }]]);
  });

  it('stops the native recognizer only while the session is still waiting for a result', async () => {
    const { native, emit } = fakeNative();
    const speech = await load(native);
    const session = speech.startSpeechRecognition(jest.fn());
    session.stop();
    expect(native.stop).toHaveBeenCalledTimes(1);
    emit('result', finalResult('xong'));
    session.stop();
    expect(native.stop).toHaveBeenCalledTimes(1);
  });

  it('reports nothing after abort, and the next session waits for the aborted one to end', async () => {
    const { native, emit } = fakeNative();
    const speech = await load(native);
    const aborted = jest.fn<void, [SpeechOutcome]>();
    speech.startSpeechRecognition(aborted).abort();
    expect(native.abort).toHaveBeenCalledTimes(1);

    let ended = false;
    const waiting = speech.speechSessionEnded().then(() => {
      ended = true;
    });
    await Promise.resolve();
    expect(ended).toBe(false);

    emit('error', { error: 'aborted', message: '' });
    emit('end');
    await waiting;
    expect(ended).toBe(true);
    expect(aborted).not.toHaveBeenCalled();

    const next = jest.fn<void, [SpeechOutcome]>();
    speech.startSpeechRecognition(next);
    emit('result', finalResult('phiên mới'));
    expect(next.mock.calls).toEqual([[{ kind: 'transcript', text: 'phiên mới' }]]);
    // Listener của native module chỉ đăng ký một lần (result, nomatch, error, end), không thêm theo từng phiên.
    expect(native.addListener).toHaveBeenCalledTimes(4);
  });

  it('stops waiting for a previous session that never ends after 1.5 seconds', async () => {
    const { native } = fakeNative();
    const speech = await load(native);
    speech.startSpeechRecognition(jest.fn()).abort();
    let ended = false;
    const waiting = speech.speechSessionEnded().then(() => {
      ended = true;
    });
    await jest.advanceTimersByTimeAsync(1499);
    expect(ended).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await waiting;
    expect(ended).toBe(true);
  });

  it('closes the session itself when the native start throws, so the next start does not wait', async () => {
    const { native } = fakeNative();
    native.start.mockImplementationOnce(() => {
      throw new Error('busy');
    });
    const speech = await load(native);
    expect(() => speech.startSpeechRecognition(jest.fn())).toThrow('busy');
    let ended = false;
    const waiting = speech.speechSessionEnded().then(() => {
      ended = true;
    });
    // Không tiến đồng hồ: phải xong ngay, không phải nhờ hết 1,5 giây chờ.
    await jest.advanceTimersByTimeAsync(0);
    expect(ended).toBe(true);
    await waiting;
  });
});
