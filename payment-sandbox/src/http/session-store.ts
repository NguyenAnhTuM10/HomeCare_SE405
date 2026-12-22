/** Bộ nhớ phiên HC-19 nối request đã ký với các bước xử lý của HTTP.
 * Router tra cứu bằng token ngẫu nhiên và dùng lại một phiên cho cùng mã giao dịch. */
import { randomUUID } from 'node:crypto';
import type { CheckoutStep, PaymentRequest } from '../domain/checkout';

const SESSION_RETENTION_MS = 30 * 60_000;

export interface CheckoutSession {
  id: string;
  payment: PaymentRequest;
  step: CheckoutStep;
  completion?: Promise<URL>;
}

// Sandbox là công cụ phát triển một tiến trình. Luật 6 của CLAUDE.md áp dụng cho replica API.
export class SessionStore {
  private readonly byId = new Map<string, CheckoutSession>();
  private readonly byTxnRef = new Map<string, CheckoutSession>();

  get(id: string): CheckoutSession | undefined {
    return this.byId.get(id);
  }

  // HC-128: querydr hỏi theo mã giao dịch của merchant.
  findByTxnRef(txnRef: string): CheckoutSession | undefined {
    return this.byTxnRef.get(txnRef);
  }

  open(payment: PaymentRequest): CheckoutSession | undefined {
    const existing = this.byTxnRef.get(payment.txnRef);
    if (existing) {
      // Giữ dữ liệu merchant ban đầu để việc tải lại URL không mở thêm một giao dịch.
      const previous = existing.payment;
      return previous.vnpAmount === payment.vnpAmount &&
        previous.returnUrl.href === payment.returnUrl.href &&
        previous.orderInfo === payment.orderInfo &&
        previous.createDate === payment.createDate
        ? existing
        : undefined;
    }

    const session: CheckoutSession = { id: randomUUID(), payment, step: { kind: 'method' } };
    this.byId.set(session.id, session);
    this.byTxnRef.set(payment.txnRef, session);
    const remove = () => {
      this.byId.delete(session.id);
      this.byTxnRef.delete(payment.txnRef);
    };
    setTimeout(() => {
      // Nếu IPN đang gửi ngay lúc hết hạn lưu, giữ phiên tới khi trả xong cùng một kết quả.
      if (session.completion) void session.completion.then(remove, remove);
      else remove();
    }, SESSION_RETENTION_MS).unref();
    return session;
  }
}
