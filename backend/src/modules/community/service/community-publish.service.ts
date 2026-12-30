/** Service phát bài: chỗ duy nhất phát sự kiện "bài lần đầu hiện với mọi người". */
import { Injectable } from '@nestjs/common';
import { COMMUNITY_POST_PUBLISHED_EVENT, type CommunityPostPublishedEvent } from '@homecare/shared';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { isPublic } from '../domain/publish-policy';
import { CommunityPublishRepository } from '../repository/community-publish.repository';
import { CommunityVideoRepository, type Processed } from '../repository/community-video.repository';

@Injectable()
export class CommunityPublishService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly posts: CommunityPublishRepository,
    private readonly videos: CommunityVideoRepository,
    private readonly outbox: OutboxService,
  ) {}

  /**
   * Gọi trong transaction vừa làm bài có thể hiện ra (đăng, duyệt, video xong). Gọi lại bao nhiêu lần cũng được:
   * chỉ lần ghi được `published_at` mới phát, nên bài ẩn rồi hiện lại không báo lần nữa.
   */
  // [GoF: Observer / Subject] Bài chỉ công bố "đã hiện" qua outbox; ai cần biết thì tự nghe, đăng bài không chờ gửi tin.
  async publishIfVisible(postId: string, tx: DbClient): Promise<void> {
    const post = await this.posts.lockForPublish(postId, tx);
    if (!post || !isPublic(post)) return;
    if (!(await this.posts.markPublished(postId, new Date(), tx))) return;
    await this.outbox.enqueue(tx, {
      type: COMMUNITY_POST_PUBLISHED_EVENT,
      aggregateType: 'community_post',
      aggregateId: postId,
      payload: { postId, authorId: post.authorId } satisfies CommunityPostPublishedEvent,
    });
  }

  /** Video nén xong và bài gắn nó được phát trong cùng một transaction. */
  markVideoReady(videoId: string, sourceKey: string, data: Processed): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await this.posts.lockPostOfVideo(videoId, tx);
      const saved = await this.videos.markReady(videoId, sourceKey, data, tx);
      // Đọc sau khi đổi video: lệnh đổi đã đợi giao dịch đăng bài đang dở, nên giờ thấy được bài đó.
      const post = saved ? await this.posts.findPostIdByVideo(videoId, tx) : null;
      if (post) await this.publishIfVisible(post.id, tx);
      return saved;
    });
  }
}
