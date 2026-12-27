/** Repository sổ Ví: chỉ thêm và đọc dòng, không có hàm sửa hay xóa. */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

@Injectable()
export class WalletEntryRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Khóa nguồn trùng thì DB báo lỗi và cả giao dịch của bên gọi bị hủy, thay vì lặng lẽ ghi hai lần. */
  async add(data: Prisma.WalletEntryCreateInput, tx: DbClient): Promise<void> {
    await tx.walletEntry.create({ data });
  }

  /** Khóa theo người, giữ tới hết giao dịch: hai yêu cầu rút cùng lúc không cùng đọc một số dư. */
  async lockOwner(ownerId: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('wallet.owner'), hashtext(${ownerId}))`;
  }

  async balanceOf(ownerId: string, tx: DbClient = this.prisma): Promise<number> {
    const { _sum } = await tx.walletEntry.aggregate({
      where: { ownerId },
      _sum: { amount: true },
    });
    return _sum.amount ?? 0;
  }

  listOf(ownerId: string, tx: DbClient) {
    return tx.walletEntry.findMany({
      where: { ownerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }
}
