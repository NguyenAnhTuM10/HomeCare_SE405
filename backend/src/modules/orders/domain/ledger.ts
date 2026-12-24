/**
 * Sổ kép: mỗi dòng gắn cùng số tiền vào bên nợ và bên có. Lớp này chỉ gom dòng, repository mới ghi xuống.
 * Khóa nguồn ghép từ sự kiện nên ghi lại cùng một sự kiện sẽ lỗi, không lặng lẽ nhân đôi tiền.
 */
import type { OrderAccount, Prisma } from '../../../generated/prisma/client';
import type { Posting } from './return-split';

export type LedgerEvent = 'collection' | 'release' | 'refund' | 'payout';

export class OrderLedger {
  readonly rows: Prisma.OrderLedgerEntryCreateManyInput[] = [];

  constructor(
    private readonly paymentId: string,
    private readonly sellerOrderId: string | null,
    private readonly event: LedgerEvent,
  ) {}

  post(debit: OrderAccount, credit: OrderAccount, amount: number, ownerId?: string, suffix = '') {
    if (amount === 0) return;
    const source = [this.event, this.sellerOrderId ?? this.paymentId, debit, credit, suffix];
    this.rows.push({
      paymentId: this.paymentId,
      sellerOrderId: this.sellerOrderId,
      sourceKey: source.join(':'),
      debit,
      credit,
      amount,
      ownerId,
    });
  }

  postAll(postings: Posting[]) {
    for (const { debit, credit, amount, ownerId } of postings)
      this.post(debit, credit, amount, ownerId);
  }
}
