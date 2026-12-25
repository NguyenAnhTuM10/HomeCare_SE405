/**
 * Gửi một thao tác trên tin đang xem (đăng, đổi giá, đổi mô tả, ẩn): chặn bấm hai lần, giữ lỗi để thử lại.
 */
import type { ResaleListing } from '@homecare/shared';
import { useRef, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import { resaleError } from './resale-api';

export type DetailFormProps = {
  listing: ResaleListing;
  back: () => void;
  onSaved: (listing: ResaleListing) => void;
};

export function useListingSave(onSaved: DetailFormProps['onSaved']) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; phoneRequired: boolean }>();
  const sending = useRef(false);
  async function send(request: () => Promise<ResaleListing>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      onSaved(await request());
    } catch (cause) {
      setError({
        message: resaleError(cause),
        phoneRequired: cause instanceof ApiError && cause.code === 'RESALE_PHONE_REQUIRED',
      });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return { busy, error, send, clearError: () => setError(undefined) };
}
