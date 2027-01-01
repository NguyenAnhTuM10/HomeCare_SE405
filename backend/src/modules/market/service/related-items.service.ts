/** Service "Xem món khác" (docs/specs/market.md mục 8): gom món cùng loại của cả hai nguồn rồi để domain xếp. */
import { Injectable } from '@nestjs/common';
import { marketQuerySchema, type ItemRef, type MarketRelated } from '@homecare/shared';
import { rankRelated } from '../domain/for-you';
import { MarketService } from './market-item.service';

/** Mỗi nguồn lấy ngần này món mới nhất của loại đó làm ứng viên (trần của một trang Chợ). */
const CANDIDATES = 40;

@Injectable()
export class RelatedItemsService {
  constructor(private readonly market: MarketService) {}

  async of(ref: ItemRef, viewerId: string): Promise<MarketRelated> {
    const [base] = await this.market.cards([ref], viewerId);
    // Món đã ẩn không còn loại hàng nên không gợi ý gì.
    if (!base.category) return { items: [] };
    const query = { ...marketQuerySchema.parse({}), category: base.category, limit: CANDIDATES };
    const found = await this.market.newest(query, viewerId);
    const ranked = rankRelated(
      base,
      found.map(({ card }) => card),
    );
    // Đọc lại theo id để thẻ có đủ tên người bán.
    return {
      items: await this.market.cards(
        ranked.map((card) => card.ref),
        viewerId,
      ),
    };
  }
}
