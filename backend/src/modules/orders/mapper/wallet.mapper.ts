/** Dựng ví từ ba nguồn: sổ (đã về), đơn đang chờ giải ngân, và hoa hồng giới thiệu. */
import type { OrderWallet } from '@homecare/shared';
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
  return {
    sales: { available: total(settled), pending: total(pending) },
    commission: {
      available: total(commissions, 'AVAILABLE'),
      pending: total(commissions, 'PENDING'),
    },
    entries: [...settled, ...pending, ...commissions].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    ),
  };
}

const total = (entries: Entry[], status?: Entry['status']) =>
  entries.reduce((sum, row) => (!status || row.status === status ? sum + row.amount : sum), 0);
