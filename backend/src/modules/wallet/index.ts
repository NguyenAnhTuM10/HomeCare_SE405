/**
 * Cửa công khai của module Ví: payments ghi tiền hoàn dịch vụ; orders ghi tiền hoàn đơn hàng, dựng màn Ví và nhận
 * yêu cầu rút (chỉ orders biết đủ tiền bán và hoa hồng để tính số dư chung).
 */
export { WalletModule, WalletAdminModule } from './wallet.module';
export { WalletLedgerService, type WalletRefund } from './service/wallet-ledger.service';
export { WithdrawalService, type NewWithdrawal } from './service/withdrawal.service';
export { toWithdrawalView } from './mapper/withdrawal.mapper';
