/**
 * Tải chi tiết bài Cộng đồng theo focus (spec §3). Retry thay yêu cầu cũ.
 * Khi bài không đọc được nữa, bỏ bản đang hiện để áp dụng quyền từ server.
 */
import type { CommunityPost } from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { communityError, getCommunityPost } from './community-api';

export function useCommunityPost(id: string) {
  const [post, setPost] = useState<CommunityPost>();
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setError('');
    void getCommunityPost(id, request.signal)
      .then((result) => {
        if (!request.signal.aborted) setPost(result);
      })
      .catch((cause: unknown) => {
        if (!request.signal.aborted) {
          setPost(undefined);
          setError(communityError(cause));
        }
      });
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      reload();
      return () => pending.current?.abort();
    }, [reload]),
  );
  return { post: post?.id === id ? post : undefined, setPost, error, reload };
}
