import { Injectable } from '@nestjs/common';
import { technicianDispatchSuspensionEventSchema } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppConfig } from '../../../common/config/app-config';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { type DbClient } from '../../../common/prisma/prisma.service';
import { LedgerRepository } from '../repository/ledger.repository';
import { nextDispatchSuspended } from '../domain/dispatch-limit';

/** Reconcile after every AVAILABLE balance change, while holding the ledger technician lock. */
@Injectable()
export class DispatchLimitService {
  constructor(
    private readonly ledger: LedgerRepository,
    private readonly config: AppConfig,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  get debtLimit(): number {
    return this.config.get('TECHNICIAN_DEBT_LIMIT_VND');
  }

  async reconcile(technicianId: string, tx: DbClient): Promise<void> {
    const balance = (await this.ledger.sumAvailable(technicianId, tx))._sum.amount ?? 0;
    const state = await tx.technicianDispatchLimit.findUnique({ where: { technicianId } });
    const suspended = state?.suspended ?? false;
    const next = nextDispatchSuspended(balance, this.debtLimit, suspended);
    if (next === suspended) return;

    const version = (state?.version ?? 0) + 1;
    await tx.technicianDispatchLimit.upsert({
      where: { technicianId },
      create: { technicianId, suspended: next, version },
      update: { suspended: next, version },
    });
    const type = next ? 'technician.dispatch_suspended' : 'technician.dispatch_resumed';
    const payload = technicianDispatchSuspensionEventSchema.parse({
      technicianId,
      version,
      reason: next ? 'COMMISSION_DEBT_LIMIT' : 'COMMISSION_DEBT_CLEARED',
    });
    await this.audit.record(
      {
        action: type,
        entityType: 'technician_dispatch_limit',
        entityId: technicianId,
        metadata: { ...payload, balance, debtLimit: this.debtLimit },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type,
      aggregateType: 'technician_dispatch_limit',
      aggregateId: technicianId,
      payload,
    });
  }
}
