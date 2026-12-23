/**
 * Lớp lưu trữ HC-127/HC-128 của cổng mock: kết quả cuối của mỗi checkout và các khoản đã hoàn, ghi ra tệp.
 * Luồng checkout ghi vào đây trước khi gửi IPN; API querydr/refund đọc lại, kể cả sau khi khởi động lại.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface StoredRefund {
  requestId: string;
  type: string;
  // VND × 100 như trên đường truyền.
  amount: string;
  // Câu trả lời đã ký, trả lại nguyên văn khi cùng mã yêu cầu được gửi lại.
  answer: Record<string, string>;
}

export interface StoredTransaction {
  // vnp_CreateDate lúc mở checkout, merchant phải gửi lại đúng ở vnp_TransactionDate.
  createDate: string;
  // Bộ tham số đã ký của IPN và URL quay về.
  callback: Record<string, string>;
  refunds: StoredRefund[];
}

// Sandbox chạy một tiến trình. Đọc và đổi tệp đồng bộ để kiểm hạn mức và ghi liền nhau.
export class TransactionStore {
  constructor(private readonly directory: string) {}

  // Bên gọi đã kiểm merchant và txnRef theo mẫu ký tự an toàn nên không đi ra ngoài thư mục lưu.
  private file(merchant: string, txnRef: string): string {
    return join(this.directory, merchant + '-' + txnRef + '.transaction.json');
  }

  find(merchant: string, txnRef: string): StoredTransaction | undefined {
    try {
      return JSON.parse(readFileSync(this.file(merchant, txnRef), 'utf8')) as StoredTransaction;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return undefined;
    }
  }

  // Kết quả chốt đầu tiên được giữ: mở lại URL sau khi mất phiên không đổi được giao dịch đã thu.
  finalize(createDate: string, callback: Record<string, string>): StoredTransaction {
    const { vnp_TmnCode: merchant = '', vnp_TxnRef: txnRef = '' } = callback;
    const existing = this.find(merchant, txnRef);
    if (existing) return existing;
    const transaction = { createDate, callback, refunds: [] };
    this.save(transaction);
    return transaction;
  }

  save(transaction: StoredTransaction): void {
    const { vnp_TmnCode: merchant = '', vnp_TxnRef: txnRef = '' } = transaction.callback;
    const file = this.file(merchant, txnRef);
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const next = file + '.tmp';
    writeFileSync(next, JSON.stringify(transaction), { mode: 0o600, flush: true });
    renameSync(next, file);
  }
}
