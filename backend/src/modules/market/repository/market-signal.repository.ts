/** Repository tín hiệu quan tâm (docs/specs/market.md mục 8). Mỗi người chỉ đọc và ghi hàng của chính mình. */
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { Signal, SignalRef, SignalType } from '../domain/for-you';

/** Đủ để biết sở thích gần đây; người hoạt động nhiều cũng không làm câu truy vấn phình ra. */
const SIGNALS_MAX = 300;

@Injectable()
export class MarketSignalRepository {
  constructor(private readonly db: PrismaService) {}

  /** Lặp lại cùng một việc với cùng một món thì tăng số đếm, không thêm dòng. */
  async record(
    userId: string,
    type: SignalType,
    { ref, category, price }: Pick<Signal, 'ref' | 'category' | 'price'>,
    now: Date,
  ) {
    const key = { userId, type, kind: ref.kind, itemId: ref.id };
    await this.db.marketSignal.upsert({
      where: { userId_type_kind_itemId: key },
      create: { ...key, category, price, lastAt: now },
      update: { category, price, lastAt: now, count: { increment: 1 } },
    });
  }

  /** Bỏ thích thì thôi tính là quan tâm. */
  async remove(userId: string, type: SignalType, { kind, id: itemId }: SignalRef) {
    await this.db.marketSignal.deleteMany({ where: { userId, type, kind, itemId } });
  }

  async recent(userId: string, since: Date): Promise<Signal[]> {
    const rows = await this.db.marketSignal.findMany({
      where: { userId, lastAt: { gte: since } },
      orderBy: { lastAt: 'desc' },
      take: SIGNALS_MAX,
    });
    return rows.map(({ type, kind, itemId, category, price, count, lastAt }) => ({
      ref: { kind: kind as SignalRef['kind'], id: itemId },
      type,
      category,
      price,
      count,
      lastAt,
    }));
  }

  /** Quá hạn thì không còn dùng để gợi ý nên xóa hẳn, không giữ lịch sử xem hàng của khách lâu hơn cần thiết. */
  async forgetOlder(userId: string, before: Date) {
    await this.db.marketSignal.deleteMany({ where: { userId, lastAt: { lt: before } } });
  }
}
