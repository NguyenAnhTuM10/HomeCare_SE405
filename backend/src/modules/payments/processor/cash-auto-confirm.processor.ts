/**
 * Layer processor HC-105: chuyển job hết hạn chờ khách sang CashPaymentService.
 * WorkerHost gọi ở role worker, dùng chung logic xác nhận với API theo PAY-6.
 */
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { IdempotentProcessor } from '../../../infra/queue';
import { CashPaymentService } from '../service/cash-payment.service';
import { CASH_AUTO_CONFIRM, cashAutoConfirmJobSchema } from './cash-auto-confirm.job';

@Injectable()
// [GoF: Template Method] Dùng khung HC-86 để kiểm payload, đo metric và thử lại khi DB tạm lỗi.
export class CashAutoConfirmProcessor extends IdempotentProcessor<typeof cashAutoConfirmJobSchema> {
  readonly queueName = CASH_AUTO_CONFIRM.queueName;
  readonly schema = cashAutoConfirmJobSchema;

  constructor(private readonly cash: CashPaymentService) {
    super();
  }

  protected handle({ paymentId }: z.output<typeof cashAutoConfirmJobSchema>): Promise<void> {
    return this.cash.autoConfirm(paymentId);
  }
}
