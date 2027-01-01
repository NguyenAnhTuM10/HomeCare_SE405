/**
 * Service bảng tin "Dành cho bạn" (docs/specs/community.md mục 6): ghép quan hệ bạn bè, sở thích lấy từ Chợ và lịch sử
 * tương tác rồi xếp hạng. Dùng cho cả bài viết lẫn video.
 */
import { Injectable } from '@nestjs/common';
import { itemRefKey, type CommunityPostPage, type CommunityPostsQuery } from '@homecare/shared';
import { refOf } from '../../../common/market/item-ref';
import { categoryOfText } from '../../../common/market/category-words';
import type { CacheSpace } from '../../../infra/redis/json-cache';
import { RankedFeed } from '../../../infra/redis/ranked-feed';
import type { AuthenticatedUser } from '../../identity';
import { MarketInterestService, MarketItemService } from '../../market';
import { PeopleDirectoryService } from '../../people';
import { rankFeed, type FeedPick } from '../domain/feed-policy';
import { CommunityFeedRepository } from '../repository/community-feed.repository';
import { CommunityRepository } from '../repository/community.repository';
import { CommunityPresenter } from './community-presenter.service';

const SNAPSHOT: CacheSpace = { name: 'community-for-you:v2', ttlSeconds: 900 };

@Injectable()
export class CommunityFeedService {
  constructor(
    private readonly feed: CommunityFeedRepository,
    private readonly posts: CommunityRepository,
    private readonly presenter: CommunityPresenter,
    private readonly people: PeopleDirectoryService,
    private readonly market: MarketItemService,
    private readonly interest: MarketInterestService,
    private readonly ranked: RankedFeed,
  ) {}

  async page(user: AuthenticatedUser, query: CommunityPostsQuery): Promise<CommunityPostPage> {
    const { kind, topic, category } = query;
    const owner = [user.id, kind ?? 'ALL', topic ?? 'ALL', category ?? 'ALL'].join(':');
    const { items: picks, nextCursor } = await this.ranked.slice(SNAPSHOT, owner, query, () =>
      this.rank(user.id, query),
    );
    // Đọc lại theo quyền xem hiện tại: bài vừa bị ẩn hoặc xóa từ lúc chụp thì vắng mặt.
    const rows = await this.posts.listByIds(
      picks.map(({ id }) => id),
      user.id,
    );
    const shown = new Map(
      (await this.presenter.presentPosts(user.id, rows)).map((post) => [post.id, post]),
    );
    return {
      items: picks.flatMap(({ id, reason }) => {
        const post = shown.get(id);
        return post ? [{ ...post, reason }] : [];
      }),
      nextCursor,
    };
  }

  private async rank(userId: string, query: CommunityPostsQuery): Promise<FeedPick[]> {
    const now = new Date();
    const [followingIds, profile, actions] = await Promise.all([
      this.people.followingIds(userId),
      this.interest.profileOf(userId, now),
      this.feed.actions(userId),
    ]);
    const { interests, hiddenPosts, cart } = profile;
    const rows = await this.feed.candidates(userId, query, followingIds, hiddenPosts);
    const ids = rows.map(({ id }) => id);
    const refs = rows.map(refOf);
    const [relations, likedByFollowing, seen, avoided, cards, watched] = await Promise.all([
      this.people.relations(userId, followingIds),
      this.feed.likesBy(followingIds, ids),
      this.feed.seenAmong(userId, ids),
      this.feed.authorsOf(hiddenPosts),
      this.market.cards(
        refs.flatMap((ref) => ref ?? []),
        userId,
      ),
      this.feed.watchedOf(ids),
    ]);
    const cardOf = new Map(cards.map((card) => [card.ref.id, card]));
    const candidates = rows
      .map(({ _count, ...row }, index) => {
        const card = refs[index] && cardOf.get(refs[index].id);
        const buyable = card?.availability === 'AVAILABLE' && !card.isMine;
        return {
          ...row,
          ..._count,
          category: row.category ?? card?.category ?? categoryOfText(row.title, row.body),
          selling: !!refs[index],
          itemKey: buyable ? itemRefKey(card.ref) : null,
          watched: watched.get(row.id) ?? [],
        };
      })
      .filter((post) => !query.category || post.category === query.category);
    const viewer = {
      id: userId,
      followingIds: new Set(followingIds),
      friendIds: new Set(followingIds.filter((id) => relations.get(id) === 'FRIENDS')),
      likedByFollowing,
      interests,
      authors: countBy(actions.map(({ authorId }) => authorId)),
      topics: countBy(actions.map(({ topic }) => topic)),
      // Đã thích hay bình luận rồi thì cũng là đã xem.
      seen: new Set([...seen, ...actions.map(({ id }) => id)]),
      avoided: new Set(avoided),
      cart,
    };
    return rankFeed(candidates, viewer, now);
  }
}

function countBy<T>(values: T[]): Map<T, number> {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}
