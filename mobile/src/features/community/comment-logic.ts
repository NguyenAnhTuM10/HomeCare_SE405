/** Luật thuần của bình luận: xếp câu trả lời dưới bình luận gốc. Không import React hay API. */
import type { CommunityComment } from '@homecare/shared';

export type CommentThread = { root: CommunityComment; replies: CommunityComment[] };

/**
 * Server trả một danh sách phẳng, cũ nhất trước, nên bình luận gốc luôn tới trước câu trả lời của nó.
 * Câu trả lời mồ côi (gốc vừa bị xóa) thì bỏ, đúng như server đang làm.
 */
export function commentThreads(items: CommunityComment[]): CommentThread[] {
  const threads = new Map<string, CommentThread>();
  for (const item of items) {
    if (item.parentId === null) threads.set(item.id, { root: item, replies: [] });
    else threads.get(item.parentId)?.replies.push(item);
  }
  return [...threads.values()];
}

/** Số bình luận mọi người cùng thấy: đang chờ duyệt hoặc bị ẩn thì chưa tính, khớp với số server đếm. */
export const shownCount = (items: CommunityComment[]) =>
  items.filter(({ moderation }) => moderation === 'VISIBLE').length;

/** Xóa bình luận gốc thì cả nhánh trả lời mất theo. */
export const withoutComment = (items: CommunityComment[], id: string) =>
  items.filter((item) => item.id !== id && item.parentId !== id);
