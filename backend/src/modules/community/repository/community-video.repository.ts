/** Repository video: worker chỉ đổi được video còn đang xử lý và đúng bản gốc, nên job chạy lại không ghi đè kết quả. */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

export type Processed = {
  playKey: string;
  posterKey: string;
  durationSeconds: number;
  width: number;
  height: number;
};

@Injectable()
export class CommunityVideoRepository {
  constructor(private readonly db: PrismaService) {}

  create(ownerId: string, sourceKey: string, tx: DbClient) {
    return tx.communityVideo.create({ data: { ownerId, sourceKey } });
  }

  find(id: string) {
    return this.db.communityVideo.findUnique({ where: { id } });
  }

  findOwned(id: string, ownerId: string) {
    return this.db.communityVideo.findFirst({ where: { id, ownerId } });
  }

  /** Video của chính người này, chưa hỏng và chưa gắn vào bài nào. */
  async isAttachable(id: string, ownerId: string, tx: DbClient) {
    const video = await tx.communityVideo.findFirst({
      where: { id, ownerId, status: { in: ['PROCESSING', 'READY'] }, post: null },
      select: { id: true },
    });
    return video !== null;
  }

  /** Video của bài đang hiện công khai; bài ẩn hoặc đã xóa thì đường dẫn cũ cũng không xem được nữa. */
  async findPublic(postId: string) {
    const post = await this.db.communityPost.findFirst({
      where: { id: postId, deletedAt: null, hiddenAt: null, video: { status: 'READY' } },
      select: { video: true },
    });
    return post?.video ?? null;
  }

  async markReady(id: string, sourceKey: string, data: Processed, tx: DbClient) {
    const { count } = await tx.communityVideo.updateMany({
      where: { id, status: 'PROCESSING', sourceKey },
      data: { status: 'READY', ...data },
    });
    return count === 1;
  }

  async markFailed(id: string, sourceKey: string, failReason: string) {
    await this.db.communityVideo.updateMany({
      where: { id, status: 'PROCESSING', sourceKey },
      data: { status: 'FAILED', failReason },
    });
  }

  async forgetSource(id: string, sourceKey: string) {
    await this.db.communityVideo.updateMany({
      where: { id, sourceKey },
      data: { sourceKey: null },
    });
  }
}
