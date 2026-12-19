/**
 * Layer listener (HC-63): nhận `payment.cash_disputed` đã commit từ OutboxRelay và nhờ CashDisputeService mở khiếu nại.
 * Chỉ nạp ở worker (SupportWorkerModule), cùng tiến trình với listener của payments.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { CashDisputeService } from '../service/cash-dispute.service';

@Injectable()
export class CashDisputeListener {
  constructor(private readonly cashDisputes: CashDisputeService) {}

  // [GoF: Observer] Payments chỉ phát sự kiện, không gọi support. suppressErrors=false để lỗi làm relay giao lại.
  @OnEvent('payment.cash_disputed', { suppressErrors: false })
  async onCashDisputed(payload: unknown): Promise<void> {
    await this.cashDisputes.openForCashMismatch(payload);
  }
}
