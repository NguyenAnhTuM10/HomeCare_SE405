/**
 * Layer mapper Cộng đồng (spec §2): trả hợp đồng công khai, không trả id tác giả hay khóa ảnh.
 * Nội dung chỉ che khi xuất; service cung cấp tên và số lượt đã gom theo lô.
 */
import type {
  AdminCommunityComment,
  CommunityComment,
  CommunityPost,
  PublicPerson,
  MarketItemCard,
  CommunityVideo,
} from '@homecare/shared';
import type {
  CommunityPost as PostRow,
  CommunityComment as CommentRow,
} from '../../../generated/prisma/client';
import { categoryOfText } from '../../../common/market/category-words';
import { communityPhotoId, maskCommunityText } from '../domain/community-policy';
import { knownFlags, moderationState } from '../domain/moderation-policy';
import type { AdminCommentRow } from '../repository/community-moderation.repository';

type AuthorRow = Pick<PostRow, 'authorRole' | 'authorId'>;

function authorOf(row: AuthorRow, people: Map<string, PublicPerson>) {
  return { ...people.get(row.authorId)!, isTechnician: row.authorRole === 'TECHNICIAN' };
}

export function postFields(
  row: PostRow,
  names: Map<string, PublicPerson>,
  counts?: { likes: number; comments: number },
  item: MarketItemCard | null = null,
  affiliate = false,
  video: CommunityVideo | null = null,
): Omit<CommunityPost, 'isMine' | 'likedByMe' | 'relation' | 'moderationNote' | 'reason'> {
  return {
    id: row.id,
    topic: row.topic,
    category: row.category ?? item?.category ?? categoryOfText(row.title, row.body),
    title: row.title === null ? null : maskCommunityText(row.title),
    body: maskCommunityText(row.body),
    serviceDomain: row.serviceDomain === 'INSPECTION' ? null : row.serviceDomain,
    photos: row.photoKeys.map(communityPhotoId),
    author: authorOf(row, names),
    item,
    affiliate,
    video,
    viewCount: row.viewCount ?? 0,
    likeCount: counts?.likes ?? 0,
    commentCount: counts?.comments ?? 0,
    hidden: row.hiddenAt !== null,
    moderation: moderationState(row),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Lý do nội dung chưa hiện. Chỉ tác giả và admin đọc được hàng đang ẩn nên không lộ cho người khác. */
export const moderationNote = (row: Pick<PostRow, 'hiddenAt' | 'hiddenReason'>) =>
  row.hiddenAt && row.hiddenReason ? maskCommunityText(row.hiddenReason) : null;

/** Phần admin cần để quyết định, giống nhau ở bài viết và bình luận. */
export function reviewFields(
  row: Pick<PostRow, 'hiddenAt' | 'hiddenBy' | 'hiddenReason' | 'flags'> & {
    reports: { reason: string; createdAt: Date }[];
  },
) {
  return {
    hidden: row.hiddenAt !== null,
    moderation: moderationState(row),
    hiddenReason: moderationNote(row),
    flags: knownFlags(row.flags),
    openReports: row.reports.map(({ reason, createdAt }) => ({
      reason: maskCommunityText(reason),
      createdAt: createdAt.toISOString(),
    })),
  };
}

export function adminCommentFields(
  row: AdminCommentRow,
  names: Map<string, PublicPerson>,
): AdminCommunityComment {
  return {
    id: row.id,
    postId: row.postId,
    postExcerpt: maskCommunityText(row.post.title ?? row.post.body).slice(0, 120),
    body: maskCommunityText(row.body),
    author: authorOf(row, names),
    createdAt: row.createdAt.toISOString(),
    ...reviewFields(row),
  };
}

export function commentFields(
  row: CommentRow & { replyTo: { authorId: string } | null },
  userId: string,
  names: Map<string, PublicPerson>,
  item: MarketItemCard | null,
): CommunityComment {
  return {
    id: row.id,
    body: maskCommunityText(row.body),
    author: authorOf(row, names),
    parentId: row.parentId,
    replyToName: row.replyTo ? (names.get(row.replyTo.authorId)?.name ?? null) : null,
    item,
    isMine: row.authorId === userId,
    moderation: moderationState(row),
    moderationNote: moderationNote(row),
    createdAt: row.createdAt.toISOString(),
  };
}
