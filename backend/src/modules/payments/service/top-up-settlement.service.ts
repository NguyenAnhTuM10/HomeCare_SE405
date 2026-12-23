/**
 * Layer service HC-107: áp kết quả đã quyết định của cổng lên một lượt nạp tiền trả nợ của KTV.
 * PaymentSettlementService gọi trong transaction đã khóa dòng nạp tiền; ghi có dưới khóa KTV. Không tự mở transaction.
 */
import { Injectable } from '@nestjs/common';
import {
  technicianTopUpFailedEventSchema,
  technicianTopUpSucceededEventSchema,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { TechnicianTopUp } from '../../../generated/prisma/client';
import type { GatewayResult } from '../domain/gateway-result';
import type { FinalStatus } from '../domain/settlement.policy';
import { LedgerRepository } from '../repository/ledger.repository';
import { PaymentRepository } from '../repository/payment.repository';
import { DispatchLimitService } from './dispatch-limit.service';

@Injectable()
export class TopUpSettlementService {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly ledger: LedgerRepository,
    private readonly dispatchLimit: DispatchLimitService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  // HC-107: chỉ ghi có dưới khóa KTV và cùng transaction với audit, outbox.
  async apply(
    current: TechnicianTopUp,
    result: GatewayResult,
    status: FinalStatus,
    now: Date,
    tx: DbClient,
  ) {
    const succeeded = status === 'SUCCEEDED';
    await this.payments.updateTopUp(
      current.id,
      { status, ...(succeeded ? { paidAt: now, providerTxnNo: result.providerTxnNo } : {}) },
      tx,
    );
    if (!succeeded) {
      await this.audit.record(
        {
          action: 'technician.top_up_failed',
          entityType: 'technician_top_up',
          entityId: current.id,
          metadata: { status },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'technician.top_up_failed',
        aggregateType: 'technician_top_up',
        aggregateId: current.id,
        payload: technicianTopUpFailedEventSchema.parse({
          topUpId: current.id,
          technicianId: current.technicianId,
          status,
        }),
      });
      return;
    }
    await this.ledger.lockTechnician(current.technicianId, tx);
    const { entry, inserted } = await this.ledger.insertEntry(
      {
        technicianId: current.technicianId,
        kind: 'TOP_UP',
        amount: current.amount,
        status: 'AVAILABLE',
        availableAt: now,
        releasedAt: now,
        sourceKey: `technician.top_up_succeeded:${current.id}`,
      },
      tx,
    );
    if (inserted) await this.dispatchLimit.reconcile(current.technicianId, tx);
    const payload = technicianTopUpSucceededEventSchema.parse({
      topUpId: current.id,
      technicianId: current.technicianId,
      entryId: entry.id,
      amount: current.amount,
      paidAt: now.toISOString(),
    });
    await this.audit.record(
      {
        action: 'technician.top_up_succeeded',
        entityType: 'technician_top_up',
        entityId: current.id,
        metadata: payload,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'technician.top_up_succeeded',
      aggregateType: 'technician_top_up',
      aggregateId: current.id,
      payload,
    });
  }
}
