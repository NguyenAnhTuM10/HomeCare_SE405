/**
 * Layer processor HC-36: cầu nối job payment.expire sang PaymentExpiryService.
 * WorkerHost gọi processor trong role worker theo quy ước của HC-86.
 */
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { IdempotentProcessor } from '../../../infra/queue';
import { PaymentExpiryService } from '../service/payment-expiry.service';
import { PAYMENT_EXPIRY, paymentExpirySchema } from './payment-expiry.job';

@Injectable()
// [GoF: Template Method] Dùng khung process của HC-86 cho kiểm payload, metric và retry của job hết hạn.
export class PaymentExpiryProcessor extends IdempotentProcessor<typeof paymentExpirySchema> {
  readonly queueName = PAYMENT_EXPIRY.queueName;
  readonly schema = paymentExpirySchema;

  constructor(private readonly expiry: PaymentExpiryService) {
    super();
  }

  protected handle({ paymentId }: z.output<typeof paymentExpirySchema>): Promise<void> {
    return this.expiry.expire(paymentId);
  }
}
