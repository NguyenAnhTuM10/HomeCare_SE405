/** Module Ví: giữ sổ tiền trong app của người dùng. Không gọi module nghiệp vụ nào, để payments và orders cùng dùng. */
import { Module } from '@nestjs/common';
import { WalletEntryRepository } from './repository/wallet-entry.repository';
import { WalletLedgerService } from './service/wallet-ledger.service';

@Module({
  providers: [WalletEntryRepository, WalletLedgerService],
  exports: [WalletLedgerService],
})
export class WalletModule {}
