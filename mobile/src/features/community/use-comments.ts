/** Tải, gửi, trả lời và xóa bình luận của một bài; dùng chung cho trang bài viết và sheet trên video. */
import type { CommunityComment } from '@homecare/shared';
import { useCallback, useRef, useState } from 'react';
import { sound } from '@/ui';
import {
  commentOnCommunityPost,
  communityError,
  deleteCommunityComment,
  listCommunityComments,
} from './community-api';
import { shownCount, withoutComment } from './comment-logic';
import type { PickedItem } from './item-picker';
import { useCommunityPage } from './use-community-page';

export function useComments(postId: string, onCount: (by: number) => void, enabled = true) {
  const load = useCallback(
    (cursor: string | undefined, signal: AbortSignal) =>
      listCommunityComments(postId, cursor, signal),
    [postId],
  );
  const page = useCommunityPage(postId, load, enabled);
  const [body, setBody] = useState('');
  const [item, setItem] = useState<PickedItem>();
  const [replyTo, setReplyTo] = useState<CommunityComment>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);

  async function run(work: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (cause) {
      setError(communityError(cause));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const send = () =>
    run(async () => {
      if (!body.trim() && !item) return;
      const created = await commentOnCommunityPost(postId, {
        body: body.trim(),
        replyTo: replyTo?.id,
        item: item?.ref,
      });
      sound('send');
      setBody('');
      setItem(undefined);
      setReplyTo(undefined);
      // Thêm ngay vào cuối để người gửi luôn thấy bình luận của mình, kể cả khi còn trang chưa tải.
      page.changeItems((items) => [...items, created]);
      onCount(shownCount([created]));
    });

  const remove = (id: string) =>
    run(async () => {
      await deleteCommunityComment(postId, id);
      const left = withoutComment(page.items, id);
      page.changeItems((items) => withoutComment(items, id));
      if (replyTo && !left.some((comment) => comment.id === replyTo.id)) setReplyTo(undefined);
      onCount(shownCount(left) - shownCount(page.items));
    });

  return {
    postId,
    page,
    body,
    setBody: (value: string) => {
      setBody(value);
      setError('');
    },
    item,
    setItem,
    replyTo,
    setReplyTo,
    error,
    busy,
    send,
    remove,
  };
}
export type Comments = ReturnType<typeof useComments>;
