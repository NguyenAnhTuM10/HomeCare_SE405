/** Dựng bài và bình luận theo lô: gom tên, thẻ món, lượt thích và quan hệ nên số truy vấn không tăng theo số dòng. */
import { Injectable } from '@nestjs/common';
import {
  itemRefKey,
  type AdminCommunityCommentPage,
  type AdminCommunityPage,
  type CommunityComment,
  type CommunityPost,
  type ItemRef,
  type MarketItemCard,
} from '@homecare/shared';
import { promotedPercent } from '../../../common/market/commission';
import { refOf } from '../../../common/market/item-ref';
import { MarketItemService } from '../../market';
import { PeopleDirectoryService } from '../../people';
import {
  adminCommentFields,
  commentFields,
  moderationNote,
  postFields,
  reviewFields,
} from '../mapper/community.mapper';
import type { AdminCommentRow } from '../repository/community-moderation.repository';
import {
  CommunityRepository,
  type AdminPostRow,
  type CommentRow,
  type PostRow,
} from '../repository/community.repository';
import { CommunityVideoService } from './community-video.service';

@Injectable()
export class CommunityPresenter {
  constructor(
    private readonly posts: CommunityRepository,
    private readonly people: PeopleDirectoryService,
    private readonly market: MarketItemService,
    private readonly videos: CommunityVideoService,
  ) {}

  async presentPosts(viewerId: string, rows: PostRow[]): Promise<CommunityPost[]> {
    if (!rows.length) return [];
    const authorIds = [...new Set(rows.map((row) => row.authorId))];
    const [people, stats, relations, items] = await Promise.all([
      this.people.people(authorIds),
      this.posts.postStats(
        rows.map(({ id }) => id),
        viewerId,
      ),
      this.people.relations(viewerId, authorIds),
      this.items(rows, viewerId),
    ]);
    return rows.map((row) => ({
      ...postFields(row, people, stats.counts.get(row.id), ...items(row), this.video(row)),
      moderationNote: moderationNote(row),
      // Chỉ bảng tin "Dành cho bạn" mới có lý do.
      reason: null,
      likedByMe: stats.liked.has(row.id),
      isMine: row.authorId === viewerId,
      relation: relations.get(row.authorId)!,
    }));
  }

  async presentAdminPosts(rows: AdminPostRow[]): Promise<AdminCommunityPage['items']> {
    const [people, items] = await Promise.all([
      this.people.people(rows.map((row) => row.authorId)),
      this.items(rows, null),
    ]);
    return rows.map((row) => ({
      ...postFields(row, people, row._count, ...items(row), this.video(row)),
      ...reviewFields(row),
    }));
  }

  async presentAdminComments(rows: AdminCommentRow[]): Promise<AdminCommunityCommentPage['items']> {
    const people = await this.people.people(rows.map((row) => row.authorId));
    return rows.map((row) => adminCommentFields(row, people));
  }

  async presentComments(viewerId: string, rows: CommentRow[]): Promise<CommunityComment[]> {
    const refs = rows.flatMap((row) => refOf(row) ?? []);
    const [people, cards] = await Promise.all([
      this.people.people(
        rows.flatMap((row) => (row.replyTo ? [row.authorId, row.replyTo.authorId] : row.authorId)),
      ),
      refs.length ? this.market.cards(refs, viewerId) : [],
    ]);
    const byRef = new Map(cards.map((card) => [itemRefKey(card.ref), card]));
    return rows.map((row) => {
      const ref = refOf(row);
      const item = ref ? (byRef.get(itemRefKey(ref)) ?? null) : null;
      return commentFields(row, viewerId, people, item);
    });
  }

  private video(row: PostRow) {
    return row.video ? this.videos.present(row.video, row.hiddenAt ? undefined : row.id) : null;
  }

  /** Thẻ món của từng bài, kèm cờ liên kết có hoa hồng để app ghi nhãn "Quảng cáo". */
  private async items(rows: PostRow[], viewerId: string | null) {
    const refs = new Map<string, ItemRef>();
    for (const row of rows) {
      const ref = refOf(row);
      if (ref) refs.set(itemRefKey(ref), ref);
    }
    if (!refs.size) return (): [null, false] => [null, false];
    const [found, creators] = await Promise.all([
      this.market.owned([...refs.values()], viewerId),
      this.people.creators(rows.filter((row) => refOf(row)).map((row) => row.authorId)),
    ]);
    const byRef = new Map(found.map((entry) => [itemRefKey(entry.card.ref), entry]));
    const now = new Date();
    return (row: PostRow): [MarketItemCard | null, boolean] => {
      const ref = refOf(row);
      const entry = ref && byRef.get(itemRefKey(ref));
      if (!entry) return [null, false];
      const { card, ownerId, commissionCuts } = entry;
      // Liên kết có hoa hồng: người đăng là người làm nội dung, món của người khác và bài này còn được trả.
      const promotes = creators.has(row.authorId) && !!ownerId && ownerId !== row.authorId;
      const current = card.commissionPercent ?? 0;
      const percent = promotedPercent(current, commissionCuts, row.createdAt, now);
      return [card, promotes && percent > 0];
    };
  }
}
