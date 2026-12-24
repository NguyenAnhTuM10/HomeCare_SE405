/** Repository Trưng bày: món của người khác mà chủ trang giới thiệu. */
import { Injectable } from '@nestjs/common';
import type { ItemColumns } from '../../../common/market/item-ref';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

@Injectable()
export class ShowcaseRepository {
  constructor(private readonly db: PrismaService) {}

  /** Không truyền `page` thì lấy hết; mỗi người tối đa `SHOWCASE_MAX` món. */
  list(ownerId: string, page?: { before?: string; take: number }) {
    return this.db.showcaseItem.findMany({
      where: { ownerId, id: page?.before ? { lt: page.before } : undefined },
      orderBy: { id: 'desc' },
      take: page?.take,
    });
  }

  find(ownerId: string, item: ItemColumns, tx: DbClient = this.db) {
    return tx.showcaseItem.findFirst({ where: { ownerId, ...item } });
  }

  count(ownerId: string, tx: DbClient) {
    return tx.showcaseItem.count({ where: { ownerId } });
  }

  /** `createdAt` do service đưa sau khi khóa: nó quyết định món này còn hưởng mức hoa hồng cũ hay không. */
  create(ownerId: string, item: ItemColumns, createdAt: Date, tx: DbClient) {
    return tx.showcaseItem.create({ data: { ownerId, ...item, createdAt } });
  }

  async remove(ownerId: string, id: string) {
    await this.db.showcaseItem.deleteMany({ where: { ownerId, id } });
  }
}
