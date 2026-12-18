/**
 * Module wiring HC-63 cho role `worker`: nghe `payment.cash_disputed` từ OutboxRelay và tự mở khiếu nại CASH_MISMATCH.
 * Chỉ cần DB, audit và outbox của shared kernel (CoreModule) nên không import booking hay kho ảnh.
 */
import { Module } from '@nestjs/common';
import { CashDisputeListener } from './listener/cash-dispute.listener';
import { DisputeRepository } from './repository/dispute.repository';
import { CashDisputeService } from './service/cash-dispute.service';
import { DisputeOpenerService } from './service/dispute-opener.service';

@Module({
  providers: [DisputeRepository, DisputeOpenerService, CashDisputeService, CashDisputeListener],
})
export class SupportWorkerModule {}
