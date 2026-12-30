/** Service giỏ hàng: giỏ chỉ nhớ món và giá người mua đã thấy; giá thật luôn lấy lại từ gian hàng. */
import { Injectable } from '@nestjs/common';
import { itemRefSchema, type CartLine, type OrderCart } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CartRepository } from '../repository/cart.repository';
import { MarketInterestService } from '../ports';
import { OrderStockService } from './order-stock.service';

@Injectable()
export class CartService {
  constructor(
    private readonly db: PrismaService,
    private readonly carts: CartRepository,
    private readonly stock: OrderStockService,
    private readonly interest: MarketInterestService,
  ) {}

  async list(buyerId: string): Promise<OrderCart> {
    const rows = await this.carts.list(buyerId);
    const refs = rows.map((row) => itemRefSchema.parse({ kind: row.kind, id: row.itemId }));
    const cards = await this.stock.cards(refs, buyerId);
    return rows.map(({ id, qty, seenPrice, variantId, version }, index) => {
      const card = cards[index];
      return {
        id,
        ref: refs[index],
        variantId,
        version: version ?? undefined,
        qty,
        seenPrice: card.availability === 'UNAVAILABLE' ? 0 : seenPrice,
        card,
      };
    });
  }

  async put(buyerId: string, line: CartLine): Promise<OrderCart> {
    const [card] = await this.stock.cards([line.ref], buyerId);
    if (card.isMine) throw AppException.conflict('ITEM_IS_YOURS', 'Không thể thêm món của bạn');
    if (card.availability !== 'AVAILABLE')
      throw AppException.conflict('ITEM_UNAVAILABLE', 'Món này không còn bán');
    await this.db.$transaction((tx) => this.carts.put(buyerId, line, tx));
    await this.interest.record(buyerId, 'CART', [line.ref]);
    return this.list(buyerId);
  }

  async remove(buyerId: string, id: string) {
    const row = await this.carts.remove(buyerId, id);
    if (!row) throw AppException.notFound();
    const ref = itemRefSchema.parse({ kind: row.kind, id: row.itemId });
    await this.interest.forget(buyerId, 'CART', ref);
  }
}
