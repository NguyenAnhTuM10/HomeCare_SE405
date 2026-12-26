/** Dựng ví từ bốn nguồn: sổ đơn hàng (đã về), đơn đang chờ giải ngân, hoa hồng giới thiệu, và tiền hoàn. */
import type { OrderWallet } from '@homecare/shared';
import type { WalletLedgerService } from '../../wallet';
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
  credits: Rows<WalletLedgerService['listOf']>,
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
  const refunds = credits.map((row): Entry => ({
    kind: 'REFUND',
    amount: row.amount,
    status: 'AVAILABLE',
    sellerOrderId: null,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
  }));
  return {
    sales: { available: total(settled), pending: total(pending) },
    commission: {
      available: total(commissions, 'AVAILABLE'),
      pending: total(commissions, 'PENDING'),
    },
    refunds: { available: total(refunds), pending: 0 },
    entries: [...settled, ...pending, ...commissions, ...refunds].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    ),
  };
}

const total = (entries: Entry[], status?: Entry['status']) =>
  entries.reduce((sum, row) => (!status || row.status === status ? sum + row.amount : sum), 0);
