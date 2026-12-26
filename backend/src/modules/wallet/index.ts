/** Cửa công khai của module Ví: payments ghi tiền hoàn dịch vụ, orders ghi tiền hoàn đơn hàng và đọc để dựng màn Ví. */
export { WalletModule } from './wallet.module';
export { WalletLedgerService, type WalletRefund } from './service/wallet-ledger.service';
