/**
 * Layer service HC-128: PaymentReconcileProcessor hỏi cổng khi thiếu xác nhận.
 * Chỉ chuyển bằng chứng đã xác minh cho PaymentSettlementService theo ADR-0003.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Counter } from 'prom-client';
import { metricsRegistry } from '../../../common/metrics/metrics';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../provider/payment-provider';
import { PaymentReconcileRepository } from '../repository/payment-reconcile.repository';
import { PaymentSettlementService } from './payment-settlement.service';

const reconciled = new Counter({
  name: 'payment_reconcile_total',
  help: 'Reconciliation attempts by outcome',
  labelNames: ['outcome'] as const,
  registers: [metricsRegistry],
});

@Injectable()
export class PaymentReconcileService {
  private readonly logger = new Logger(PaymentReconcileService.name);
  constructor(
    private readonly attempts: PaymentReconcileRepository,
    private readonly settlement: PaymentSettlementService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  async scan(): Promise<void> {
    const counts = {
      paid: 0,
      review: 0,
      not_paid: 0,
      unknown: 0,
      error: 0,
      amount: 0,
      double_payment: 0,
    };
    const rows = await this.attempts.candidates(this.provider.name, new Date());
    for (const row of rows) {
      try {
        if (!(await this.attempts.claim(row, this.provider.name))) continue;
        // ADR-0003: gọi mạng ngoài transaction. Mã 99 không ký hoặc chưa thu không đổi trạng thái.
        const { txnRef, createdAt, providerTxnNo } = row;
        const result = await this.provider.queryTransaction({ txnRef, createdAt, providerTxnNo });
        if (result.outcome === 'not_paid' || result.outcome === 'unknown') {
          counts[result.outcome]++;
          continue;
        }
        const { outcome } = await this.settlement.reconcile(txnRef, result);
        if (outcome === 'double_payment') counts.double_payment++;
        else if (outcome === 'amount_mismatch') counts.amount++;
        else counts[result.outcome]++;
      } catch {
        // Một lượt lỗi không chặn lô sau và không đưa phản hồi cổng vào log.
        counts.error++;
      }
    }
    for (const [outcome, count] of Object.entries(counts)) reconciled.inc({ outcome }, count);
    this.logger.log(counts, 'Kết quả đối soát giao dịch');
  }
}
