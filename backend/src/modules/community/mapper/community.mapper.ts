/**
 * Layer mapper Cộng đồng (spec §2): trả hợp đồng công khai, không trả id tác giả hay khóa ảnh.
 * Nội dung chỉ che khi xuất; service cung cấp tên và số lượt đã gom theo lô.
 */
import type {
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
import { communityPhotoId, maskCommunityText } from '../domain/community-policy';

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
): Omit<CommunityPost, 'isMine' | 'likedByMe' | 'relation'> {
  return {
    id: row.id,
    topic: row.topic,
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
    createdAt: row.createdAt.toISOString(),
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
    createdAt: row.createdAt.toISOString(),
  };
}
