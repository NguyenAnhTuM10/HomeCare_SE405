/** Processor: báo người theo dõi theo lô. Chạy lại an toàn nhờ `dedupeKey` của từng người. */
import { Injectable } from '@nestjs/common';
import { NotificationTemplate } from '@homecare/shared';
import type { z } from 'zod';
import { IdempotentProcessor } from '../../../infra/queue';
import { NotificationsService } from '../../notifications';
import { PeopleDirectoryService } from '../../people';
import { maskCommunityText } from '../domain/community-policy';
import {
  EXCERPT_LENGTH,
  isPublic,
  NOTICE_WINDOW_MS,
  NOTICES_PER_AUTHOR,
} from '../domain/publish-policy';
import { CommunityPublishRepository } from '../repository/community-publish.repository';
import { POST_FANOUT_JOB } from './post-fanout.job';

const BATCH = 200;
const TEMPLATES = [
  NotificationTemplate.COMMUNITY_NEW_POST,
  NotificationTemplate.COMMUNITY_FRIEND_POST,
];

@Injectable()
export class PostFanoutProcessor extends IdempotentProcessor<typeof POST_FANOUT_JOB.schema> {
  // Lần lượt từng bài, để hai bài đăng sát nhau không cùng đếm thiếu và vượt giới hạn mỗi ngày.
  override readonly concurrency = 1;
  readonly queueName = POST_FANOUT_JOB.queueName;
  readonly schema = POST_FANOUT_JOB.schema;

  constructor(
    private readonly posts: CommunityPublishRepository,
    private readonly people: PeopleDirectoryService,
    private readonly notifications: NotificationsService,
  ) {
    super();
  }

  // [GoF: Observer / ConcreteObserver] Phần gửi tin của người nghe: module đăng bài không biết ai đang theo dõi.
  protected async handle({ postId, authorId }: z.output<typeof POST_FANOUT_JOB.schema>) {
    let before: string | undefined;
    do {
      // Đọc lại mỗi lô: bài bị ẩn hoặc xóa giữa chừng thì ngừng gửi.
      const post = await this.posts.findForNotice(postId);
      if (!post || !isPublic(post)) return;
      const page = { before, take: BATCH };
      const followers = await this.people.connectionIds(authorId, 'FOLLOWERS', page);
      await this.notify(postId, authorId, post, followers);
      before = followers.length === BATCH ? followers[BATCH - 1] : undefined;
    } while (before);
  }

  private async notify(
    postId: string,
    authorId: string,
    post: { body: string; videoId: string | null },
    followers: string[],
  ) {
    const userIds = followers.filter((id) => id !== authorId);
    if (!userIds.length) return;
    const since = new Date(Date.now() - NOTICE_WINDOW_MS);
    const others = (await this.posts.publishedIdsSince(authorId, since)).filter(
      (id) => id !== postId,
    );
    const [sent, relations, people] = await Promise.all([
      this.notifications.countByPost(userIds, TEMPLATES, others, since),
      this.people.relations(authorId, userIds),
      this.people.people([authorId]),
    ]);
    const data = {
      postId,
      name: people.get(authorId)!.name,
      excerpt: maskCommunityText(post.body).slice(0, EXCERPT_LENGTH),
      isVideo: post.videoId !== null,
    };
    for (const userId of userIds) {
      if ((sent.get(userId) ?? 0) >= NOTICES_PER_AUTHOR) continue;
      const template =
        relations.get(userId) === 'FRIENDS'
          ? NotificationTemplate.COMMUNITY_FRIEND_POST
          : NotificationTemplate.COMMUNITY_NEW_POST;
      // Khóa không theo mẫu tin: đổi từ theo dõi sang bạn bè giữa hai lần chạy vẫn chỉ một tin.
      await this.notifications.send(userId, template, data, {
        dedupeKey: `post:${postId}:${userId}`,
      });
    }
  }
}
