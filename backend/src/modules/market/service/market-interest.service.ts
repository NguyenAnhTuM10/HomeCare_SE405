/**
 * Service ghi nhận quan tâm: trang món, giỏ, đơn và lượt thích bài đều báo về đây. Chỉ phục vụ gợi ý nên lỗi thì ghi log
 * rồi bỏ qua; không bao giờ làm hỏng việc mua hàng hay thích bài. Gọi sau khi giao dịch chính đã xong.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { ItemRef } from '@homecare/shared';
import { SIGNAL_DAYS, type SignalType } from '../domain/for-you';
import { MarketSignalRepository } from '../repository/market-signal.repository';
import { MarketItemService } from './market-item.service';

export const signalsSince = (now: Date) => new Date(now.getTime() - SIGNAL_DAYS * 86_400_000);

@Injectable()
export class MarketInterestService {
  private readonly logger = new Logger(MarketInterestService.name);

  constructor(
    private readonly market: MarketItemService,
    private readonly signals: MarketSignalRepository,
  ) {}

  async record(userId: string, type: SignalType, refs: ItemRef[]): Promise<void> {
    try {
      const now = new Date();
      // Loại hàng và giá lấy từ thẻ do server dựng, không tin app. Món đã ẩn hoặc của chính mình thì không tính.
      for (const { ref, category, price, isMine } of await this.market.cards(refs, userId))
        if (category && price !== null && !isMine)
          await this.signals.record(userId, type, { ref, category, price }, now);
      await this.signals.forgetOlder(userId, signalsSince(now));
    } catch (error) {
      this.logger.warn(`Không ghi được tín hiệu ${type}: ${String(error)}`);
    }
  }
}
