/** Repository sổ Ví: chỉ thêm và đọc dòng, không có hàm sửa hay xóa. */
import { Injectable } from '@nestjs/common';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

@Injectable()
export class WalletEntryRepository {
  /** Khóa nguồn trùng thì DB báo lỗi và cả giao dịch hoàn tiền bị hủy, thay vì lặng lẽ cộng hai lần. */
  async add(data: Prisma.WalletEntryCreateInput, tx: DbClient): Promise<void> {
    await tx.walletEntry.create({ data });
  }

  listOf(ownerId: string, tx: DbClient) {
    return tx.walletEntry.findMany({
      where: { ownerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }
}
