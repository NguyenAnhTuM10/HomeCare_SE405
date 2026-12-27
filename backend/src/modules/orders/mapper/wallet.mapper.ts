/** Dựng ví từ các nguồn: sổ đơn hàng (đã về), đơn đang chờ giải ngân, hoa hồng, và sổ Ví (tiền hoàn, tiền rút). */
import type { OrderWallet } from '@homecare/shared';
import { toWithdrawalView, type WalletLedgerService, type WithdrawalService } from '../../wallet';
import type { CommissionRepository } from '../repository/commission.repository';
import type { OrderLedgerRepository } from '../repository/order-ledger.repository';
import type { OrderRepository } from '../repository/order.repository';
import { itemTitles } from './order.mapper';

type Rows<T extends (...args: never[]) => Promise<unknown>> = Awaited<ReturnType<T>>;
type Entry = OrderWallet['entries'][number];

export function walletView(
  ledger: Rows<OrderLedgerRepository['listOfSeller']>,
  awaiting: Rows<OrderRepository['listAwaitingPayout']>,
  rewards: Rows<CommissionRepository['listOfReferrer']>,
  walletRows: Rows<WalletLedgerService['listOf']>,
  withdrawals: Rows<WithdrawalService['listOf']>,
): OrderWallet {
  const settled = ledger.map((row): Entry => {
    const cost = row.debit === 'SELLER';
    return {
      kind: cost ? 'RETURN_COST' : 'SALE',
      amount: cost ? -row.amount : row.amount,
      status: 'AVAILABLE',
      sellerOrderId: row.sellerOrderId,
      title: itemTitles(row.sellerOrder!.orderItems),
      createdAt: row.createdAt.toISOString(),
    };
  });
  const pending = awaiting.map((row): Entry => ({
    kind: 'SALE',
    amount: row.sellerNet,
    status: 'PENDING',
    sellerOrderId: row.id,
    title: itemTitles(row.orderItems),
    createdAt: row.createdAt.toISOString(),
  }));
  const commissions = rewards.flatMap(({ status, amount, orderItem, createdAt }): Entry[] =>
    status === 'RESERVED'
      ? []
      : [
          {
            kind: 'COMMISSION',
            amount,
            status,
            // Người giới thiệu chỉ thấy số tiền và tên món, không thấy đơn của ai.
            sellerOrderId: null,
            title: orderItem.title,
            createdAt: createdAt.toISOString(),
          },
        ],
  );
  const moves = walletRows.map((row): Entry => ({
    kind: row.kind,
    amount: row.amount,
    status: 'AVAILABLE',
    sellerOrderId: null,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
  }));
  const refunds = moves.filter(({ kind }) => kind === 'REFUND');
  return {
    // Cùng công thức với OrderWalletService.available, số dùng để duyệt lệnh rút.
    available: total(settled) + total(commissions, 'AVAILABLE') + total(moves),
    sales: { available: total(settled), pending: total(pending) },
    commission: {
      available: total(commissions, 'AVAILABLE'),
      pending: total(commissions, 'PENDING'),
    },
    refunds: { available: total(refunds), pending: 0 },
    entries: [...settled, ...pending, ...commissions, ...moves].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    ),
    withdrawals: withdrawals.map(toWithdrawalView),
  };
}

const total = (entries: Entry[], status?: Entry['status']) =>
  entries.reduce((sum, row) => (!status || row.status === status ? sum + row.amount : sum), 0);
