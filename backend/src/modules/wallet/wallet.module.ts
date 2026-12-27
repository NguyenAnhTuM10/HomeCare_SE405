/**
 * Module Ví: giữ sổ tiền trong app và yêu cầu rút tiền. Không gọi module nghiệp vụ nào, để payments và orders cùng dùng.
 * WalletModule chỉ có service nên nạp được ở worker; WalletAdminModule thêm route cho admin, chỉ nạp ở vai trò api.
 */
import { Module } from '@nestjs/common';
import { UserDirectoryModule } from '../identity';
import { WithdrawalAdminController } from './controller/withdrawal-admin.controller';
import { WalletEntryRepository } from './repository/wallet-entry.repository';
import { WithdrawalRepository } from './repository/withdrawal.repository';
import { WalletLedgerService } from './service/wallet-ledger.service';
import { WithdrawalService } from './service/withdrawal.service';

@Module({
  imports: [UserDirectoryModule],
  providers: [WalletEntryRepository, WithdrawalRepository, WalletLedgerService, WithdrawalService],
  exports: [WalletLedgerService, WithdrawalService],
})
export class WalletModule {}

@Module({ imports: [WalletModule], controllers: [WithdrawalAdminController] })
export class WalletAdminModule {}
