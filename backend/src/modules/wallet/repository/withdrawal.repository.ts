/** Repository yêu cầu rút tiền. Mọi thay đổi chạy trong giao dịch của service, sau khi đã khóa dòng. */
import { Injectable } from '@nestjs/common';
import type { WithdrawalStatus } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

const OWNER_HISTORY_LIMIT = 20;
const ADMIN_LIST_LIMIT = 100;

@Injectable()
export class WithdrawalRepository {
  constructor(private readonly prisma: PrismaService) {}

  hasPending(ownerId: string, tx: DbClient) {
    return tx.walletWithdrawal.count({ where: { ownerId, status: 'PENDING' } });
  }

  create(data: Prisma.WalletWithdrawalCreateInput, tx: DbClient) {
    return tx.walletWithdrawal.create({ data });
  }

  listOf(ownerId: string, tx: DbClient) {
    return tx.walletWithdrawal.findMany({
      where: { ownerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: OWNER_HISTORY_LIMIT,
    });
  }

  /** Chờ lâu nhất đứng trước khi còn phải xử lý; đã xong thì mới nhất trước. */
  listByStatus(status: WithdrawalStatus) {
    const order = status === 'PENDING' ? 'asc' : 'desc';
    return this.prisma.walletWithdrawal.findMany({
      where: { status },
      orderBy: [{ createdAt: order }, { id: order }],
      take: ADMIN_LIST_LIMIT,
    });
  }

  /** Khóa dòng để hai admin, hoặc hai lần bấm, xếp hàng chứ không cùng quyết định. */
  async lock(id: string, tx: DbClient) {
    await tx.$queryRaw`SELECT 1 FROM wallet_withdrawals WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.walletWithdrawal.findUnique({ where: { id } });
  }

  update(id: string, data: Prisma.WalletWithdrawalUpdateInput, tx: DbClient) {
    return tx.walletWithdrawal.update({ where: { id }, data });
  }

  async isReferenceUsed(reference: string, tx: DbClient): Promise<boolean> {
    return (await tx.walletWithdrawal.count({ where: { reference } })) > 0;
  }
}
