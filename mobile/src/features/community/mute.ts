/** Lựa chọn tắt tiếng video, nhớ giữa các lần mở app. Mặc định tắt tiếng (spec màn Video). */
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

const KEY = 'homecare.video_sound';
let muted = true;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

const read = () =>
  Platform.OS === 'web'
    ? Promise.resolve(globalThis.localStorage?.getItem(KEY) ?? null)
    : SecureStore.getItemAsync(KEY);
void read()
  .then((value) => {
    if (value === 'on') {
      muted = false;
      emit();
    }
  })
  .catch(() => undefined);

export function setVideoMuted(next: boolean) {
  muted = next;
  emit();
  const value = next ? 'off' : 'on';
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(KEY, value);
  else void SecureStore.setItemAsync(KEY, value).catch(() => undefined);
}

export const useVideoMuted = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => muted,
    () => muted,
  );
