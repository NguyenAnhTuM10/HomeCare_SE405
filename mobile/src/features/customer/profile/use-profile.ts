/**
 * Tải thông tin hồ sơ khách từ máy chủ (HC-32).
 * Tab Hồ sơ và màn Thông tin cá nhân dùng chung luồng tải lại khi mở màn hoặc bấm Thử lại.
 */
import type { ProfileView } from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api-client';

export function useProfile(ownerId: string | undefined) {
  const [profile, setProfile] = useState<ProfileView>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const request = useRef<AbortController>(null);

  const reload = useCallback(() => {
    if (!ownerId) return;
    // Bỏ yêu cầu cũ khi đổi màn hoặc thử lại để phản hồi tới muộn không ghi đè dữ liệu mới.
    request.current?.abort();
    const next = new AbortController();
    request.current = next;
    setLoading(true);
    setError('');
    void api<ProfileView>('/profile', { signal: next.signal, ownerId })
      .then((data) => {
        if (!next.signal.aborted) setProfile(data);
      })
      .catch((cause: unknown) => {
        if (!next.signal.aborted) {
          setError(cause instanceof ApiError ? cause.message : 'Không thể tải hồ sơ.');
        }
      })
      .finally(() => {
        if (!next.signal.aborted) setLoading(false);
      });
  }, [ownerId]);

  useFocusEffect(
    useCallback(() => {
      reload();
      return () => request.current?.abort();
    }, [reload]),
  );

  return { profile: profile?.id === ownerId ? profile : undefined, error, loading, reload };
}
