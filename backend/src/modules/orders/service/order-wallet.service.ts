/** Service ví: tiền bán lấy từ sổ đơn hàng, phần chờ lấy từ đơn và hoa hồng chưa giải ngân, tiền hoàn từ sổ Ví. */
import { Injectable } from '@nestjs/common';
import type { OrderWallet } from '@homecare/shared';
import type { SellerBalance } from '../../../common/market/seller-balance';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { WalletLedgerService } from '../../wallet';
import { walletView } from '../mapper/wallet.mapper';
import { CommissionRepository } from '../repository/commission.repository';
import { OrderLedgerRepository } from '../repository/order-ledger.repository';
import { OrderRepository } from '../repository/order.repository';

@Injectable()
export class OrderWalletService implements SellerBalance {
  constructor(
    private readonly db: PrismaService,
    private readonly ledgers: OrderLedgerRepository,
    private readonly orders: OrderRepository,
    private readonly commissions: CommissionRepository,
    private readonly wallet: WalletLedgerService,
  ) {}

  /** Tiền bán đã ghi có trừ phí trả hàng; âm khi người bán còn nợ. */
  balanceOf(sellerId: string): Promise<number> {
    return this.ledgers.balance('SELLER', sellerId);
  }

  async read(userId: string): Promise<OrderWallet> {
    // Cùng một ảnh chụp, để tiền không vừa nằm ở phần chờ vừa nằm ở phần đã về.
    const [ledger, pending, rewards, refunds] = await this.db.$transaction(
      async (tx) =>
        [
          await this.ledgers.listOfSeller(userId, tx),
          await this.orders.listAwaitingPayout(userId, tx),
          await this.commissions.listOfReferrer(userId, tx),
          await this.wallet.listOf(userId, tx),
        ] as const,
      { isolationLevel: 'RepeatableRead' },
    );
    return walletView(ledger, pending, rewards, refunds);
  }
}
