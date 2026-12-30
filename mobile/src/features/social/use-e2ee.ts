/** Nối lớp mã hóa với máy thật: kho khóa, số ngẫu nhiên, API. Mỗi tài khoản đăng nhập một bộ riêng. */
import type { DirectThread } from '@homecare/shared';
import { getRandomValues } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { useAuth } from '@/auth/auth-context';
import { onSessionChange } from '@/lib/api-client';
import { createDirectE2ee, type DirectE2ee, type SecretStore } from './direct-e2ee';
import { getDirectKeys, getMe, registerDirectKey } from './social-api';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
// Bản web chỉ để chạy thử giao diện: localStorage không phải chỗ giữ khóa bí mật cho người dùng thật.
const store: SecretStore =
  Platform.OS === 'web'
    ? {
        read: async (name) => globalThis.localStorage?.getItem(name) ?? null,
        write: async (name, value) => globalThis.localStorage?.setItem(name, value),
      }
    : {
        read: (name) => SecureStore.getItemAsync(name, options),
        write: (name, value) => SecureStore.setItemAsync(name, value, options),
      };

const instances = new Map<string, DirectE2ee>();
// Đăng xuất thì bỏ, để lần đăng nhập sau đăng ký khóa lại.
onSessionChange((user) => {
  if (!user) instances.clear();
});

function instanceFor(userId: string): DirectE2ee {
  let instance = instances.get(userId);
  if (!instance) {
    let publicId: Promise<string> | undefined;
    instance = createDirectE2ee({
      userId,
      store,
      // Dùng `getRandomValues`: `getRandomBytes` của expo-crypto lùi về Math.random ở một số bản dev.
      randomBytes: (length) => getRandomValues(new Uint8Array(length)),
      myPublicId: () =>
        (publicId ??= getMe().then(
          (me) => me.publicId,
          (cause) => {
            publicId = undefined;
            throw cause;
          },
        )),
      registerKey: registerDirectKey,
      getKeys: getDirectKeys,
    });
    instances.set(userId, instance);
  }
  return instance;
}

export function useE2ee(): DirectE2ee | undefined {
  const { user } = useAuth();
  return user ? instanceFor(user.id) : undefined;
}

/** Đặt một chỗ ở gốc app: đăng nhập xong là có khóa ngay, để cả tin đầu tiên người khác gửi tới cũng được mã hóa. */
export function useE2eeRegistration(userId: string | null) {
  useEffect(() => {
    // Mất mạng thì thôi, mở hộp thư hoặc cuộc trò chuyện sẽ đăng ký lại.
    if (userId)
      void instanceFor(userId)
        .register()
        .catch(() => undefined);
  }, [userId]);
}

/** Hộp thư: đăng ký khóa và giải mã dòng xem trước ngay trên máy, theo mã tin. */
export function useDirectPreviews(threads: DirectThread[] | undefined) {
  const e2ee = useE2ee();
  const [previews, setPreviews] = useState<Record<string, string>>({});
  useEffect(() => {
    void e2ee?.register().catch(() => undefined);
  }, [e2ee]);
  useEffect(() => {
    let stale = false;
    for (const thread of threads ?? []) {
      const last = thread.lastMessageCipher;
      if (!e2ee || !last) continue;
      void e2ee.preview(thread).then((text) => {
        if (!stale && text !== null)
          setPreviews((old) => ({ ...old, [last.clientMessageId]: text }));
      });
    }
    return () => {
      stale = true;
    };
  }, [e2ee, threads]);
  return previews;
}
