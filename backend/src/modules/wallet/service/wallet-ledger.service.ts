/**
 * Service sổ Ví. Bên gọi truyền `tx` của mình để khoản hoàn và dòng tiền vào ví luôn cùng commit hoặc cùng hủy.
 * Mỗi nguồn tiền có khóa riêng nên một lần hoàn chỉ vào ví đúng một lần, kể cả khi worker chạy lại.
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

@Injectable()
export class WalletLedgerService {
  constructor(private readonly entries: WalletEntryRepository) {}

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

  listOf(ownerId: string, tx: DbClient) {
    return this.entries.listOf(ownerId, tx);
  }
}
