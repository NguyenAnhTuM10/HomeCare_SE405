/** Cổng đọc bài cho mạng xã hội, dùng cùng bộ lọc hiển thị của Cộng đồng. */
import { Injectable, Module } from '@nestjs/common';
import type { ItemRef } from '@homecare/shared';
import type { DbClient } from '../../common/prisma/prisma.service';
import { maskCommunityText } from './domain/community-policy';
import { CommunityRepository } from './repository/community.repository';

@Injectable()
export class CommunityDirectoryService {
  constructor(private readonly posts: CommunityRepository) {}

  visible(id: string, viewerId: string, tx?: DbClient) {
    return this.posts.findVisible(id, viewerId, 'write', tx);
  }

  async previews(ids: string[], viewerId: string) {
    const rows = await this.posts.visiblePosts(ids, viewerId);
    return new Map(
      rows.map((row) => [
        row.id,
        { id: row.id, excerpt: maskCommunityText(row.body).slice(0, 200) },
      ]),
    );
  }

  /** Bài đang hiện có gắn món này, mới nhất trước, không tính bài của chính chủ món. */
  async promoting(ref: ItemRef, ownerId: string) {
    const rows = await this.posts.postsWithItem(ref, ownerId);
    return rows.map((row) => ({
      id: row.id,
      authorId: row.authorId,
      excerpt: maskCommunityText(row.title ?? row.body).slice(0, 120),
      isVideo: row.videoId !== null,
    }));
  }

  stats(authorId: string, viewerId: string) {
    return this.posts.authorStats(authorId, viewerId);
  }
}

@Module({
  providers: [CommunityRepository, CommunityDirectoryService],
  exports: [CommunityRepository, CommunityDirectoryService],
})
export class CommunityDirectoryModule {}
