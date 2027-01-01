/**
 * Service bài viết Cộng đồng (spec §2–3): bảng tin, đăng, xóa, thích, xem và báo cáo.
 * Bình luận ở CommunityCommentService, kiểm duyệt ở CommunityModerationService.
 */
import { Injectable } from '@nestjs/common';
import {
  COMMUNITY_POSTS_PER_HOUR,
  type CommunityPost,
  type CommunityPostsQuery,
  type CommunityViewInput,
  type CreateCommunityPostInput,
  type ReportCommunityPostInput,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { categoryOfText } from '../../../common/market/category-words';
import { itemColumns, refOf } from '../../../common/market/item-ref';
import { assertContentAllowed } from '../../../common/text/content-check';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../identity';
import { MarketInterestService } from '../../market';
import { PeopleDirectoryService } from '../../people';
import { hourBefore, pageOf, positionOf } from '../domain/community-policy';
import { vietnamDay, watchedPercent, watchSignals } from '../domain/video-policy';
import { CommunityRepository } from '../repository/community.repository';
import { CommunityAccessService, missingPost } from './community-access.service';
import { CommunityFeedService } from './community-feed.service';
import { CommunityPhotoService } from './community-photo.service';
import { CommunityPresenter } from './community-presenter.service';
import { CommunityPublishService } from './community-publish.service';
import { CommunityScreeningService } from './community-screening.service';
import { CommunityVideoService } from './community-video.service';

@Injectable()
export class CommunityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly posts: CommunityRepository,
    private readonly access: CommunityAccessService,
    private readonly presenter: CommunityPresenter,
    private readonly people: PeopleDirectoryService,
    private readonly photos: CommunityPhotoService,
    private readonly videos: CommunityVideoService,
    private readonly screening: CommunityScreeningService,
    private readonly interest: MarketInterestService,
    private readonly feed: CommunityFeedService,
    private readonly publisher: CommunityPublishService,
  ) {}

  async list(user: AuthenticatedUser, query: CommunityPostsQuery) {
    // Trang của một người luôn theo thời gian, không xếp theo sở thích người xem.
    if (query.feed === 'FOR_YOU' && !query.author) return this.feed.page(user, query);
    const authorIds = await this.authorFilter(user.id, query);
    const rows = await this.posts.listPosts(user.id, query, positionOf(query.cursor), authorIds);
    const { page, nextCursor } = pageOf(rows, query.limit);
    return { items: await this.presenter.presentPosts(user.id, page), nextCursor };
  }

  /** `undefined` là không lọc. App gửi publicId của tác giả, không bao giờ là id tài khoản. */
  private async authorFilter(viewerId: string, { author, feed }: CommunityPostsQuery) {
    const [profile, following] = await Promise.all([
      author ? this.people.find(author) : null,
      feed === 'FOLLOWING' ? this.people.followingIds(viewerId) : undefined,
    ]);
    if (!author) return following;
    if (!profile || (following && !following.includes(profile.userId))) return [];
    return [profile.userId];
  }

  async detail(user: AuthenticatedUser, id: string) {
    const row = await this.access.requireVisible(user, id);
    const [post] = await this.presenter.presentPosts(user.id, [row]);
    return post;
  }

  async createPost(
    user: AuthenticatedUser,
    input: CreateCommunityPostInput,
  ): Promise<CommunityPost> {
    const { photoKeys = [], item, videoId, ...data } = input;
    // Vi phạm rõ thì từ chối trước khi đọc ảnh hay mở giao dịch.
    const flags = assertContentAllowed(data.title, data.body);
    const card = await this.access.assertItem(user, item);
    await this.photos.assertUploaded(user.id, photoKeys);
    const row = await this.prisma.$transaction(async (tx) => {
      // Đếm cả bài đã xóa, và lấy mốc giờ sau khi lấy khóa để chặn các yêu cầu đồng thời.
      await this.posts.lockUser(user.id, tx);
      if (videoId) await this.videos.assertAttachable(user.id, videoId, tx);
      const now = new Date();
      const count = await this.posts.countRecentPosts(user.id, hourBefore(now), tx);
      if (count >= COMMUNITY_POSTS_PER_HOUR)
        throw new AppException(
          'RATE_LIMITED',
          'Bạn đã đăng 5 bài trong một giờ. Vui lòng thử lại sau.',
          429,
        );
      const checked = { authorId: user.id, body: data.body, flags, now };
      const created = await this.posts.createPost(
        {
          ...data,
          ...(await this.screening.screen('POST', checked, tx)),
          topic: data.topic ?? 'TIP',
          photoKeys,
          videoId,
          ...itemColumns(item),
          // Tính một lần lúc đăng: loại của món gắn kèm, không có thì đoán từ chữ.
          category: card?.category ?? categoryOfText(data.title, data.body),
          authorId: user.id,
          authorRole: user.role,
          createdAt: now,
        },
        tx,
      );
      await this.access.recordPost(user, created.id, 'created', tx);
      // Bị giữ hoặc video chưa xong thì chưa phát; lúc đó admin hoặc worker video sẽ gọi lại.
      await this.publisher.publishIfVisible(created.id, tx);
      return created;
    });
    const [post] = await this.presenter.presentPosts(user.id, [row]);
    return post;
  }

  async deletePost(user: AuthenticatedUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      // Chủ bài xóa được cả bài đang bị ẩn; khóa hàng để không lẫn với lúc admin kiểm duyệt.
      await this.posts.lockPost(id, tx);
      await this.access.requireVisible(user, id, 'read', tx);
      const { count } = await this.posts.deletePost(id, user.id, new Date(), tx);
      if (!count) throw missingPost();
      await this.access.recordPost(user, id, 'deleted', tx);
    });
  }

  async media(user: AuthenticatedUser, postId: string, photoId: string) {
    // Admin phải xem được ảnh của bài đã ẩn để quyết định hiện lại hay không.
    const access = user.role === 'ADMIN' ? 'admin' : 'read';
    const row = await this.access.requireVisible(user, postId, access);
    return this.photos.read(row.photoKeys, photoId);
  }

  async setLike(user: AuthenticatedUser, id: string, liked: boolean) {
    const { post, likeCount } = await this.prisma.$transaction(async (tx) => {
      const post = await this.access.requireVisible(user, id, 'write', tx);
      return { post, likeCount: await this.posts.setLike(id, user.id, liked, tx) };
    });
    // Thích một bài có gắn món là dấu hiệu quan tâm món đó, Chợ dùng để gợi ý (market.md mục 8).
    const item = refOf(post);
    if (liked && item) await this.interest.record(user.id, 'LIKE', [item]);
    // Bài không gắn món vẫn cho biết họ thích chuyện bếp núc, cây cảnh hay dọn dẹp.
    if (liked && !item) await this.interest.recordPost(user.id, 'LIKE', post);
    if (!liked) await this.interest.forgetPost(user.id, 'LIKE', id);
    return { liked, likeCount };
  }

  /** Bài này thôi hiện trong "Dành cho bạn", và người đăng cũng ít hiện hơn. Bài vẫn đọc được ở chỗ khác. */
  async dismiss(user: AuthenticatedUser, id: string) {
    const post = await this.access.requireVisible(user, id);
    await this.interest.recordPost(user.id, 'HIDE', { ...post, item: refOf(post) });
  }

  async view(user: AuthenticatedUser, id: string, { watchedSeconds }: CommunityViewInput = {}) {
    const { post, viewCount, percent, previous } = await this.prisma.$transaction(async (tx) => {
      await this.posts.lockPost(id, tx);
      const post = await this.access.requireVisible(user, id, 'read', tx);
      const today = vietnamDay(new Date());
      const seen = { post, viewCount: post.viewCount, percent: null, previous: null };
      if (post.authorId === user.id) return seen;
      if (post.videoId === null) {
        await this.posts.markRead(id, user.id, today, tx);
        return seen;
      }
      const viewCount = (await this.posts.addView(id, user.id, today, tx)) ?? post.viewCount;
      const percent = watchedPercent(watchedSeconds, post.video?.durationSeconds ?? null);
      if (percent === null) return { ...seen, viewCount };
      const previous = await this.posts.saveWatched(id, user.id, today, percent, tx);
      return { post, viewCount, percent, previous };
    });
    if (post.authorId !== user.id) {
      // App không báo số giây thì vẫn tính là đã quan tâm như trước.
      const types =
        percent === null
          ? (['VIEW'] as const)
          : watchSignals(previous, percent, post.video!.durationSeconds!);
      for (const type of types)
        await this.interest.recordPost(user.id, type, { ...post, item: refOf(post) });
    }
    return { viewCount };
  }

  async report(user: AuthenticatedUser, id: string, { reason }: ReportCommunityPostInput) {
    await this.prisma.$transaction(async (tx) => {
      const post = await this.access.requireVisible(user, id, 'write', tx);
      const { count } = await this.posts.createReport(id, user.id, reason, tx);
      if (!count)
        throw AppException.conflict('COMMUNITY_REPORT_EXISTS', 'Bạn đã báo cáo bài viết này');
      await this.screening.holdIfReported('POST', { ...post, postId: id }, tx);
    });
  }
}
