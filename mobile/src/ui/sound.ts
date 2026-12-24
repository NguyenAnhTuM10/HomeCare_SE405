// Bộ giao diện Sương sớm: tiếng phản hồi ngắn. Web tạo bằng Web Audio như bản mẫu; máy thật phát file
// WAV trong assets/sounds bằng expo-audio. Có công tắc tắt, lưu trong máy.
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import tap from '../../assets/sounds/tap.wav';
import like from '../../assets/sounds/like.wav';
import follow from '../../assets/sounds/follow.wav';
import add from '../../assets/sounds/add.wav';
import send from '../../assets/sounds/send.wav';
import cash from '../../assets/sounds/cash.wav';

export type SoundName = 'tap' | 'like' | 'follow' | 'add' | 'send' | 'cash';

const KEY = 'homecare.sound_off';
let enabled = true;
const listeners = new Set<() => void>();

function read(): Promise<string | null> {
  if (Platform.OS === 'web') return Promise.resolve(globalThis.localStorage?.getItem(KEY) ?? null);
  return SecureStore.getItemAsync(KEY);
}
void read()
  .then((v) => {
    if (v === '1') {
      enabled = false;
      listeners.forEach((l) => l());
    }
  })
  .catch(() => undefined);

export function setSoundEnabled(on: boolean) {
  enabled = on;
  listeners.forEach((l) => l());
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(KEY, on ? '0' : '1');
  else void SecureStore.setItemAsync(KEY, on ? '0' : '1').catch(() => undefined);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** Trạng thái công tắc âm thanh, dùng cho dòng cài đặt. */
export const useSoundEnabled = () =>
  useSyncExternalStore(
    subscribe,
    () => enabled,
    () => enabled,
  );

// [tần số, bắt đầu (s), dài (s), dạng sóng, âm lượng]
type Note = [number, number, number, OscillatorType?, number?];
const SONGS: Record<SoundName, Note[]> = {
  tap: [[520, 0, 0.05, 'triangle', 0.05]],
  like: [
    [660, 0, 0.12],
    [990, 0.07, 0.16],
  ],
  follow: [
    [523, 0, 0.1],
    [784, 0.08, 0.18],
  ],
  add: [
    [392, 0, 0.09, 'triangle'],
    [587, 0.09, 0.14, 'triangle'],
  ],
  send: [
    [880, 0, 0.07],
    [1175, 0.05, 0.1],
  ],
  cash: [523, 659, 784, 1047].map((f, i): Note => [f, i * 0.09, 0.28]),
};

let context: AudioContext | undefined;
function playWeb(name: SoundName) {
  context ??= new AudioContext();
  const ac = context;
  if (ac.state === 'suspended') void ac.resume();
  for (const [f, t, d, type = 'sine', v = 0.13] of SONGS[name]) {
    const oscillator = ac.createOscillator();
    const gain = ac.createGain();
    const start = ac.currentTime + t;
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(f, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(v, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + d);
    oscillator.connect(gain).connect(ac.destination);
    oscillator.start(start);
    oscillator.stop(start + d + 0.02);
  }
}

const FILES: Record<SoundName, number> = {
  tap,
  like,
  follow,
  add,
  send,
  cash,
};
const players: Partial<Record<SoundName, AudioPlayer>> = {};

export function sound(name: SoundName) {
  if (!enabled) return;
  try {
    if (Platform.OS === 'web') return playWeb(name);
    const player = (players[name] ??= createAudioPlayer(FILES[name]));
    void player.seekTo(0);
    player.play();
  } catch {
    // Máy không có âm thanh thì bỏ qua: tiếng chỉ là phụ.
  }
}
