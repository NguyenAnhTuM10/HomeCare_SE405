/**
 * Service sổ Ví. Bên gọi truyền `tx` của mình để sự kiện nguồn và dòng tiền luôn cùng commit hoặc cùng hủy.
 * Mỗi nguồn tiền có khóa riêng nên một sự kiện chỉ ghi vào ví đúng một lần, kể cả khi worker chạy lại.
 */
import { Injectable } from '@nestjs/common';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { WalletEntryRepository } from '../repository/wallet-entry.repository';

export interface WalletRefund {
  /** Mã khoản hoàn, duy nhất trên cả hai nguồn (UUID). */
  refundId: string;
  ownerId: string;
  amount: number;
  /** Dòng khách đọc trong lịch sử ví. */
  title: string;
}

interface WithdrawalMoney {
  id: string;
  ownerId: string;
  amount: number;
}

@Injectable()
export class WalletLedgerService {
  constructor(private readonly entries: WalletEntryRepository) {}

  /** Mọi thao tác làm giảm số dư của một người phải giữ khóa này trước khi đọc số dư. */
  lockOwner(ownerId: string, tx: DbClient): Promise<void> {
    return this.entries.lockOwner(ownerId, tx);
  }

  /** Tiền hoàn trừ các lần rút; chưa gồm tiền bán và hoa hồng (sổ của orders). */
  balanceOf(ownerId: string, tx?: DbClient): Promise<number> {
    return this.entries.balanceOf(ownerId, tx);
  }

  /** Cộng tiền hoàn vào ví của khách. */
  async creditRefund(
    { refundId, ownerId, amount, title }: WalletRefund,
    tx: DbClient,
  ): Promise<void> {
    await this.entries.add(
      { ownerId, kind: 'REFUND', amount, title, sourceKey: `refund:${refundId}` },
      tx,
    );
  }

  /** Giữ tiền ngay khi gửi yêu cầu rút, trước khi admin chuyển khoản. */
  async holdWithdrawal({ id, ownerId, amount }: WithdrawalMoney, tx: DbClient): Promise<void> {
    await this.entries.add(
      {
        ownerId,
        kind: 'WITHDRAWAL',
        amount: -amount,
        title: 'Rút tiền về ngân hàng',
        sourceKey: `withdrawal:${id}`,
      },
      tx,
    );
  }

  /** Yêu cầu bị từ chối: trả lại đúng số đã giữ. */
  async returnWithdrawal({ id, ownerId, amount }: WithdrawalMoney, tx: DbClient): Promise<void> {
    await this.entries.add(
      {
        ownerId,
        kind: 'WITHDRAWAL_RETURN',
        amount,
        title: 'Trả lại tiền rút không thành công',
        sourceKey: `withdrawal_return:${id}`,
      },
      tx,
    );
  }

  listOf(ownerId: string, tx: DbClient) {
    return this.entries.listOf(ownerId, tx);
  }
}
