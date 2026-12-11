import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface RefundRequest {
  merchant: string;
  txnRef: string;
  transactionNo: string;
  paidAmount: number;
  refundAmount: number;
  refundId: string;
}

interface Receipt {
  transactionNo: string;
  paidAmount: number;
  refunds: Array<{ id: string; amount: number }>;
}

export class RefundStore {
  constructor(private readonly directory: string) {}

  // Sandbox chạy một tiến trình. Đọc và đổi tệp đồng bộ để kiểm hạn mức và ghi liền nhau.
  record(request: RefundRequest): boolean {
    const { merchant, txnRef, transactionNo, paidAmount, refundAmount, refundId } = request;
    const file = join(this.directory, merchant + '-' + txnRef + '.json');
    let receipt: Receipt;
    try {
      receipt = JSON.parse(readFileSync(file, 'utf8')) as Receipt;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      receipt = { transactionNo, paidAmount, refunds: [] };
    }
    if (receipt.transactionNo !== transactionNo || receipt.paidAmount !== paidAmount) return false;
    const replay = receipt.refunds.find(({ id }) => id === refundId);
    if (replay) return replay.amount === refundAmount;

    const refunded = receipt.refunds.reduce((total, { amount }) => total + amount, 0);
    if (refundAmount > paidAmount - refunded) return false;
    receipt.refunds.push({ id: refundId, amount: refundAmount });

    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const next = file + '.tmp';
    writeFileSync(next, JSON.stringify(receipt), { mode: 0o600, flush: true });
    renameSync(next, file);
    return true;
  }
}
