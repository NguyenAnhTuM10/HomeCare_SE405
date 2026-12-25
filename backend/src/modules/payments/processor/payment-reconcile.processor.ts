/**
 * Layer processor HC-128: PaymentsWorkerModule đặt lịch và xử lý job quét giao dịch.
 * Queue riêng theo HC-86, các replica dùng chung định danh từng khoảng thời gian.
 */
import { Injectable, Logger, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import { AppConfig } from '../../../common/config/app-config';
import {
  defineJob,
  enqueue,
  IdempotentProcessor,
  InjectQueue,
  jobIdOf,
} from '../../../infra/queue';
import { PaymentReconcileService } from '../service/payment-reconcile.service';

export const PAYMENT_RECONCILE = defineJob({
  queueName: 'payments-reconcile',
  name: 'payment.reconcile',
  schema: z.object({}).strict(),
});

@Injectable()
export class PaymentReconcileScheduler implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly logger = new Logger(PaymentReconcileScheduler.name);
  constructor(
    private readonly config: AppConfig,
    @InjectQueue(PAYMENT_RECONCILE.queueName) private readonly queue: Queue,
  ) {}
  onModuleInit() {
    if (this.config.get('APP_ROLE') !== 'worker') return;
    const interval = this.config.get('PAYMENT_RECONCILE_INTERVAL_MS');
    // HC-128: BullMQ giữ job đã xong để replica thức dậy muộn không đặt trùng.
    this.timer = setInterval(() => {
      const jobId = jobIdOf(PAYMENT_RECONCILE.name, Math.floor(Date.now() / interval));
      void enqueue(this.queue, PAYMENT_RECONCILE, {}, { jobId }).catch(() =>
        this.logger.error('Không đặt được job đối soát'),
      );
    }, interval);
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
}

@Injectable()
// [GoF: Template Method] HC-86 kiểm payload và retry, bước riêng của HC-128 chỉ gọi quét.
export class PaymentReconcileProcessor extends IdempotentProcessor<
  typeof PAYMENT_RECONCILE.schema
> {
  readonly queueName = PAYMENT_RECONCILE.queueName;
  readonly schema = PAYMENT_RECONCILE.schema;
  constructor(private readonly reconciliation: PaymentReconcileService) {
    super();
  }
  protected handle() {
    return this.reconciliation.scan();
  }
}
