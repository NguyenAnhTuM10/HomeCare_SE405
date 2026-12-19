import type { AuthUser } from '@homecare/shared';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import {
  onOfferAction,
  onPushOpened,
  onPushTokenChange,
  pushSupported,
  registerForPush,
} from '@/lib/push';
import { openPushNotification } from './open-notification';

/**
 * HC-93 · Push cho người đang đăng nhập. Gắn một lần ở root layout.
 * - Đăng nhập (hoặc mở app còn phiên): xin quyền (một lần mỗi phiên) và gửi token lên server.
 *   Chưa được (mất mạng, chưa cho quyền) thì thử lại mỗi lần app quay lại trước mặt, không hỏi lại
 *   quyền (Android chỉ cho hỏi vài lần). Token đổi thì gửi lại.
 * - Bấm push: mở đúng màn (kể cả push đã mở app từ trạng thái tắt).
 * - Bấm Nhận/Từ chối trên push lời mời (HC-97) khi app đang mở.
 * Gỡ token khi đăng xuất nằm ở `auth-context`, trước khi phiên bị thu hồi.
 */
export function usePushNotifications(user: AuthUser | null): void {
  const userId = user?.id ?? null;
  const role = user ? (user.role === 'TECHNICIAN' ? 'TECHNICIAN' : 'CUSTOMER') : null;

  useEffect(() => {
    if (!userId || !pushSupported) return;
    let active = true;
    let registered = false;
    let running = false;
    let asked = false;

    const attempt = () => {
      if (registered || running) return;
      running = true;
      const ask = !asked;
      asked = true;
      registerForPush(ask)
        .then((result) => {
          if (active) registered = result === 'registered';
        })
        .catch(() => undefined)
        .finally(() => {
          running = false;
        });
    };

    attempt();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') attempt();
    });
    const tokenChange = onPushTokenChange(() => {
      registered = false;
      attempt();
    });
    return () => {
      active = false;
      appState.remove();
      tokenChange();
    };
  }, [userId]);

  useEffect(() => {
    if (!role) return;
    const opened = onPushOpened((data) => openPushNotification(role, data));
    const offers = role === 'TECHNICIAN' ? onOfferAction() : () => undefined;
    return () => {
      opened();
      offers();
    };
  }, [role]);
}
