// Chạy một thao tác gửi đi: chặn bấm hai lần, giữ câu lỗi để hiện dưới nút.
import { useRef, useState } from 'react';

import { ApiError } from '@/lib/api-client';
import { feel } from '@/ui';

export const errorText = (e: unknown) =>
  e instanceof ApiError ? e.message : 'Chưa làm được. Bạn thử lại nhé.';

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  async function run(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
      feel('success');
    } catch (e) {
      feel('warning');
      setError(errorText(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run, clear: () => setError('') };
}
