/** Mapper yêu cầu rút tiền: một chỗ quyết định ai được thấy số tài khoản đầy đủ. */
import type { AdminWithdrawal, BankCode, WithdrawalView } from '@homecare/shared';
import type { WalletWithdrawal } from '../../../generated/prisma/client';

export function toWithdrawalView(row: WalletWithdrawal): WithdrawalView {
  return {
    id: row.id,
    amount: row.amount,
    bankCode: row.bankCode as BankCode,
    accountLast4: row.accountLast4,
    status: row.status,
    reference: row.reference,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

export function toAdminWithdrawal(
  row: WalletWithdrawal,
  ownerName: string,
  adminId: string,
): AdminWithdrawal {
  const { claimedBy, claimedAt } = row;
  return {
    ...toWithdrawalView(row),
    ownerName,
    accountName: row.accountName,
    // Chỉ người đang chuyển khoản cần số đầy đủ; các admin khác thấy 4 số cuối.
    accountNumber: claimedBy === adminId ? row.accountNumber : null,
    claim:
      claimedBy && claimedAt ? { adminId: claimedBy, claimedAt: claimedAt.toISOString() } : null,
  };
}
