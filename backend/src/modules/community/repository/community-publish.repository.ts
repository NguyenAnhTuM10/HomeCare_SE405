/** Repository phát bài: khóa và đọc trạng thái hiển thị, đánh dấu lần đầu công khai, đọc bài để báo tin. */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

const state = {
  authorId: true,
  hiddenAt: true,
  deletedAt: true,
  video: { select: { status: true } },
} as const;

@Injectable()
export class CommunityPublishRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Khóa hàng bài rồi hàng video. Nhờ vậy lúc admin duyệt, lúc đăng bài và lúc worker nén xong video không thể cùng
   * đọc trạng thái cũ của nhau rồi cả hai bỏ qua.
   */
  async lockForPublish(postId: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM community_posts WHERE id = ${postId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT v.id FROM community_videos v
      WHERE v.id = (SELECT video_id FROM community_posts WHERE id = ${postId}::uuid) FOR SHARE`;
    return tx.communityPost.findUnique({ where: { id: postId }, select: state });
  }

  /** Khóa bài đang gắn video này (nếu đã có), cùng thứ tự bài trước video sau như lúc kiểm duyệt. */
  async lockPostOfVideo(videoId: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM community_posts WHERE video_id = ${videoId}::uuid FOR UPDATE`;
  }

  findPostIdByVideo(videoId: string, tx: DbClient) {
    return tx.communityPost.findUnique({ where: { videoId }, select: { id: true } });
  }

  async markPublished(postId: string, now: Date, tx: DbClient) {
    const { count } = await tx.communityPost.updateMany({
      where: { id: postId, publishedAt: null },
      data: { publishedAt: now },
    });
    return count === 1;
  }

  findForNotice(postId: string) {
    return this.prisma.communityPost.findUnique({
      where: { id: postId },
      select: { ...state, body: true, videoId: true },
    });
  }

  async publishedIdsSince(authorId: string, since: Date) {
    const rows = await this.prisma.communityPost.findMany({
      where: { authorId, publishedAt: { gte: since } },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
}
