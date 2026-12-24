/** Thả tim lạc quan, lỗi thì trả lại. Gọi lại nhiều lần vẫn một kết quả ở server. */
import type { CommunityLike, CommunityPost } from '@homecare/shared';
import { useRef, useState } from 'react';
import { feel, sound } from '@/ui';
import { likeCommunityPost } from './community-api';

export function useLike(post: CommunityPost, onLike: (like: CommunityLike) => void) {
  const [pending, setPending] = useState<CommunityLike>();
  const busy = useRef(false);
  const shown = pending ?? { liked: post.likedByMe, likeCount: post.likeCount };

  async function setLiked(liked: boolean) {
    if (liked) {
      sound('like');
      feel('success');
    }
    if (busy.current || post.hidden || liked === post.likedByMe) return;
    busy.current = true;
    setPending({ liked, likeCount: Math.max(0, post.likeCount + (liked ? 1 : -1)) });
    try {
      onLike(await likeCommunityPost(post.id, liked));
    } catch {
      // Lỗi mạng: tim trở về như cũ, người dùng bấm lại được.
    } finally {
      busy.current = false;
      setPending(undefined);
    }
  }

  return { ...shown, setLiked: (liked: boolean) => void setLiked(liked) };
}
