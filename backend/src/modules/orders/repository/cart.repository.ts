/** Repository giỏ hàng: mỗi người một giỏ, mỗi món hoặc phân loại một dòng. */
import { Injectable } from '@nestjs/common';
import type { CartLine } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

const columnsOf = (line: CartLine) => ({
  itemId: line.ref.id,
  kind: line.ref.kind,
  variantId: line.variantId,
  qty: line.qty,
  seenPrice: line.seenPrice,
});

@Injectable()
export class CartRepository {
  constructor(private readonly db: PrismaService) {}

  list(buyerId: string) {
    return this.db.cart.findMany({ where: { buyerId }, orderBy: { id: 'asc' } });
  }

  /** Ghi đè dòng cũ của cùng món; khóa theo món để bấm hai lần không ra hai dòng. */
  async put(buyerId: string, line: CartLine, tx: DbClient) {
    const key = line.variantId ?? line.ref.id;
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${buyerId}),hashtext(${key}))`;
    const where = {
      buyerId,
      variantId: line.variantId,
      itemId: line.variantId ? undefined : line.ref.id,
    };
    const data = { ...columnsOf(line), buyerId, version: line.version ?? null };
    const { count } = await tx.cart.updateMany({ where, data });
    if (!count) await tx.cart.create({ data });
  }

  /** Trả món vừa bỏ, `null` khi dòng không có hoặc của người khác. */
  async remove(buyerId: string, id: string) {
    const row = await this.db.cart.findFirst({ where: { id, buyerId } });
    const { count } = await this.db.cart.deleteMany({ where: { id, buyerId } });
    return count ? row : null;
  }

  /** Bỏ đúng những dòng vừa đặt; dòng đã đổi số lượng ở máy khác thì giữ lại. */
  async clearOrdered(buyerId: string, lines: CartLine[], tx: DbClient) {
    await tx.cart.deleteMany({ where: { buyerId, OR: lines.map(columnsOf) } });
  }
}
