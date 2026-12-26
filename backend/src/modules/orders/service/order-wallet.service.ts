/** Service ví: tiền bán lấy từ sổ đơn hàng, phần chờ lấy từ đơn và hoa hồng chưa giải ngân, tiền hoàn từ sổ Ví. */
import { Injectable } from '@nestjs/common';
import type { OrderWallet, RequestWithdrawal, WithdrawalView } from '@homecare/shared';
import type { SellerBalance } from '../../../common/market/seller-balance';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { PasswordConfirmService } from '../../identity';
import { toWithdrawalView, WalletLedgerService, WithdrawalService } from '../../wallet';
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
    private readonly withdrawals: WithdrawalService,
    private readonly passwords: PasswordConfirmService,
  ) {}

  /**
   * Tiền bán đã ghi có trừ phí trả hàng; âm khi người bán còn nợ. Lấy thêm số dư chung của ví: người đã rút hết
   * tiền bán rồi mới phát sinh phí trả hàng cũng là đang nợ, dù riêng sổ bán hàng vẫn dương.
   */
  async balanceOf(sellerId: string): Promise<number> {
    const [sales, available] = await Promise.all([
      this.ledgers.balance('SELLER', sellerId),
      this.available(sellerId),
    ]);
    return Math.min(sales, available);
  }

  /** Số dư rút được: tiền bán + hoa hồng đã nhận + tiền hoàn - đã rút. */
  private async available(userId: string, tx?: DbClient): Promise<number> {
    const parts = [
      await this.ledgers.balance('SELLER', userId, tx),
      await this.commissions.availableOf(userId, tx),
      await this.wallet.balanceOf(userId, tx),
    ];
    return parts.reduce((sum, part) => sum + part, 0);
  }

  /** Gửi yêu cầu rút. Kiểm mật khẩu ngoài giao dịch vì Argon2 chậm; số dư đọc dưới khóa của chủ ví. */
  async withdraw(
    ownerId: string,
    { password, ...input }: RequestWithdrawal,
  ): Promise<WithdrawalView> {
    await this.passwords.assertCorrect(ownerId, password);
    const row = await this.db.$transaction(async (tx) => {
      await this.wallet.lockOwner(ownerId, tx);
      const available = await this.available(ownerId, tx);
      return this.withdrawals.open({ ...input, ownerId }, available, tx);
    });
    return toWithdrawalView(row);
  }

  async read(userId: string): Promise<OrderWallet> {
    // Cùng một ảnh chụp, để tiền không vừa nằm ở phần chờ vừa nằm ở phần đã về.
    const [ledger, pending, rewards, moves, withdrawals] = await this.db.$transaction(
      async (tx) =>
        [
          await this.ledgers.listOfSeller(userId, tx),
          await this.orders.listAwaitingPayout(userId, tx),
          await this.commissions.listOfReferrer(userId, tx),
          await this.wallet.listOf(userId, tx),
          await this.withdrawals.listOf(userId, tx),
        ] as const,
      { isolationLevel: 'RepeatableRead' },
    );
    return walletView(ledger, pending, rewards, moves, withdrawals);
  }
}
