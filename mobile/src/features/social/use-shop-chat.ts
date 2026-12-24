/** Mở cuộc trò chuyện với gian hàng, kèm món đang xem để shop biết khách hỏi về món nào. */
import type { ItemRef } from '@homecare/shared';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { openThread, socialError } from './social-api';

export function useShopChat() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);

  async function open(shopId: string, item?: ItemRef) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const { id } = await openThread({ shopId });
      router.push({
        pathname: '/customer/community/chat/[id]',
        params: { id, kind: item?.kind, item: item?.id },
      });
    } catch (cause) {
      setError(socialError(cause));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return { open, busy, error };
}
