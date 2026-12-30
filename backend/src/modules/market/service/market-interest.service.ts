/**
 * Service ghi nhận quan tâm: trang món, giỏ, đơn và lượt thích bài đều báo về đây. Chỉ phục vụ gợi ý nên lỗi thì ghi log
 * rồi bỏ qua; không bao giờ làm hỏng việc mua hàng hay thích bài. Gọi sau khi giao dịch chính đã xong.
 */
import { Injectable, Logger } from '@nestjs/common';
import { itemRefKey, type ItemRef } from '@homecare/shared';
import { categoryOfText } from '../../../common/market/category-words';
import {
  cartIntent,
  interestsOf,
  SIGNAL_DAYS,
  type Signal,
  type SignalType,
} from '../domain/for-you';
import { MarketSignalRepository } from '../repository/market-signal.repository';
import { MarketItemService } from './market-item.service';

export const signalsSince = (now: Date) => new Date(now.getTime() - SIGNAL_DAYS * 86_400_000);

export type PostTopic = { id: string; title: string | null; body: string; item?: ItemRef };

@Injectable()
export class MarketInterestService {
  private readonly logger = new Logger(MarketInterestService.name);

  constructor(
    private readonly market: MarketItemService,
    private readonly signals: MarketSignalRepository,
  ) {}

  async record(userId: string, type: SignalType, refs: ItemRef[]): Promise<void> {
    await this.quietly(type, async () => {
      const now = new Date();
      // Loại hàng và giá lấy từ thẻ do server dựng, không tin app. Món đã ẩn hoặc của chính mình thì không tính.
      for (const { ref, category, price, isMine } of await this.market.cards(refs, userId))
        if (category && price !== null && !isMine)
          await this.signals.record(userId, type, { ref, category, price }, now);
      await this.signals.forgetOlder(userId, signalsSince(now));
    });
  }

  /** Người này đọc, thích hoặc bình luận một bài: Chợ biết thêm loại hàng họ quan tâm. Bài không nói về đồ đạc thì bỏ qua. */
  async recordPost(userId: string, type: SignalType, post: PostTopic): Promise<void> {
    await this.quietly(type, async () => {
      const ref = { kind: 'POST', id: post.id } as const;
      const [card] = post.item ? await this.market.cards([post.item], userId) : [];
      const category = card?.category ?? categoryOfText(post.title, post.body);
      if (!category && type !== 'HIDE') return;
      await this.signals.record(userId, type, { ref, category, price: 0 }, new Date());
    });
  }

  /** Bỏ món khỏi giỏ thì thôi coi là đang định mua. */
  async forget(userId: string, type: SignalType, ref: ItemRef): Promise<void> {
    await this.quietly(type, () => this.signals.remove(userId, type, ref));
  }

  async forgetPost(userId: string, type: SignalType, id: string): Promise<void> {
    await this.quietly(type, () => this.signals.remove(userId, type, { kind: 'POST', id }));
  }

  /** Cho bảng tin Cộng đồng: mức quan tâm từng loại hàng từ 0 tới 1, món đang định mua, và các bài đã bỏ qua. */
  async profileOf(userId: string, now: Date) {
    const signals = await this.signals.recent(userId, signalsSince(now));
    return {
      interests: new Map([...interestsOf(signals, now)].map(([key, { share }]) => [key, share])),
      hiddenPosts: signals
        .filter(({ type, ref }) => type === 'HIDE' && ref.kind === 'POST')
        .map(({ ref }) => ref.id),
      cart: await this.cartOf(userId, signals, now),
    };
  }

  private async cartOf(userId: string, signals: Signal[], now: Date) {
    const refs = cartIntent(signals, now);
    if (!refs.length) return [];
    // Món đã ẩn thì thẻ không còn tên và loại hàng nên rơi ra.
    return (await this.market.cards(refs, userId)).flatMap(({ ref, category, title }) =>
      category && title ? [{ key: itemRefKey(ref), category, title }] : [],
    );
  }

  private async quietly(type: SignalType, work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      this.logger.warn(`Không ghi được tín hiệu ${type}: ${String(error)}`);
    }
  }
}
