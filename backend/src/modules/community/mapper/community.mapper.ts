/**
 * Layer mapper Cộng đồng (spec §2): trả hợp đồng công khai, không trả id tác giả hay khóa ảnh.
 * Nội dung chỉ che khi xuất; service cung cấp tên và số lượt đã gom theo lô.
 */
import type { CommunityComment, CommunityPost } from '@homecare/shared';
import type {
  CommunityPost as PostRow,
  CommunityComment as CommentRow,
} from '../../../generated/prisma/client';
import { authorLabel, communityPhotoId, maskCommunityText } from '../domain/community-policy';

type AuthorRow = Pick<PostRow, 'authorRole' | 'authorId'>;

function authorOf(row: AuthorRow, names: Map<string, string>) {
  const isTechnician = row.authorRole === 'TECHNICIAN';
  return { name: authorLabel(names.get(row.authorId), isTechnician), isTechnician };
}

export function postFields(
  row: PostRow,
  names: Map<string, string>,
  counts?: { likes: number; comments: number },
): Omit<CommunityPost, 'isMine' | 'likedByMe'> {
  return {
    id: row.id,
    topic: row.topic,
    body: maskCommunityText(row.body),
    serviceDomain: row.serviceDomain === 'INSPECTION' ? null : row.serviceDomain,
    photos: row.photoKeys.map(communityPhotoId),
    author: authorOf(row, names),
    likeCount: counts?.likes ?? 0,
    commentCount: counts?.comments ?? 0,
    hidden: row.hiddenAt !== null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function commentFields(
  row: CommentRow,
  userId: string,
  names: Map<string, string>,
): CommunityComment {
  return {
    id: row.id,
    body: maskCommunityText(row.body),
    author: authorOf(row, names),
    isMine: row.authorId === userId,
    createdAt: row.createdAt.toISOString(),
  };
}
