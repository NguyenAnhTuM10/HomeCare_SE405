import { Injectable } from '@nestjs/common';
import {
  payoutTransferredSchema,
  type markPayoutTransferredSchema,
  type WeeklyPayouts,
} from '@homecare/shared';
import type { z } from 'zod';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
// Báo cáo truyền transaction để đọc số dư cùng snapshot với các chỉ số khác.
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { TechnicianLedgerEntry } from '../../../generated/prisma/client';
import { payoutAmount, payoutBalanceRevision, payoutWeekStart } from '../domain/payout';
import { LedgerRepository } from '../repository/ledger.repository';
import { DispatchLimitService } from './dispatch-limit.service';

const PAYOUT_TRANSFERRED = 'ledger.payout_transferred';
const LEDGER_ENTITY = 'technician_ledger_entry';

@Injectable()
export class PayoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly dispatchLimit: DispatchLimitService,
  ) {}

  async list(): Promise<WeeklyPayouts> {
    return this.prisma.$transaction(
      async (tx) => {
        // Dùng cùng điều kiện với báo cáo nhưng chỉ đề xuất số tiền ghi được trong một bút toán.
        const { weekStart, eligible, payouts } = await this.weeklyBalances(new Date(), tx);
        return {
          weekStart,
          eligible: eligible.map(({ technicianId, available, amount }) => ({
            technicianId,
            amount,
            balanceRevision: payoutBalanceRevision(weekStart, technicianId, available),
          })),
          transferred: payouts.map((entry) => toPayout(entry, weekStart)),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  // HC-130: chia sẻ cách loại KTV đã được chi trong tuần giữa danh sách và báo cáo.
  async weeklyBalances(now: Date, tx: DbClient) {
    const weekStart = payoutWeekStart(now);
    const payouts = await this.ledger.findPayouts(payoutPrefix(weekStart), tx);
    const alreadyPaid = new Set(payouts.map((entry) => entry.technicianId));
    const eligible = [];
    for (const balance of await this.ledger.findPositiveBalances(tx)) {
      const { technicianId } = balance;
      const available = balance._sum.amount ?? 0;
      const amount = payoutAmount(available);
      if (alreadyPaid.has(technicianId) || amount === 0) continue;
      eligible.push({ technicianId, available, amount });
    }
    return { weekStart, eligible, payouts };
  }

  async markTransferred(
    technicianId: string,
    input: z.output<typeof markPayoutTransferredSchema>,
    actorId: string,
  ) {
    const canonicalTechnicianId = technicianId.toLowerCase();
    return this.prisma.$transaction(async (tx) => {
      const { weekStart, balanceRevision } = input;
      await this.ledger.lockTechnician(canonicalTechnicianId, tx);
      const sourceKey = payoutPrefix(weekStart) + canonicalTechnicianId;
      const existing = await this.ledger.findBySourceKey(sourceKey, tx);
      if (existing) return toPayout(existing, weekStart);

      const transferredAt = new Date();
      if (weekStart !== payoutWeekStart(transferredAt)) {
        throw AppException.conflict('CONFLICT', 'Đợt chi trả đã đổi, vui lòng tải lại danh sách');
      }
      const balance = await this.ledger.sumAvailable(canonicalTechnicianId, tx);
      const available = balance._sum.amount ?? 0;
      const amount = payoutAmount(available);
      if (
        amount === 0 ||
        payoutBalanceRevision(weekStart, canonicalTechnicianId, available) !== balanceRevision
      ) {
        throw AppException.conflict('CONFLICT', 'Số dư không còn đủ điều kiện, vui lòng tải lại');
      }

      const { entry } = await this.ledger.insertEntry(
        {
          technicianId: canonicalTechnicianId,
          kind: 'PAYOUT',
          amount: -amount,
          status: 'AVAILABLE',
          availableAt: transferredAt,
          releasedAt: transferredAt,
          sourceKey,
        },
        tx,
      );
      await this.dispatchLimit.reconcile(canonicalTechnicianId, tx);
      const payload = toPayout(entry, weekStart);
      await this.audit.record(
        {
          action: PAYOUT_TRANSFERRED,
          entityType: LEDGER_ENTITY,
          entityId: entry.id,
          actorId,
          actorRole: 'ADMIN',
          metadata: payload,
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: PAYOUT_TRANSFERRED,
        aggregateType: LEDGER_ENTITY,
        aggregateId: entry.id,
        payload,
      });
      return payload;
    });
  }
}

function payoutPrefix(weekStart: string): string {
  return `${PAYOUT_TRANSFERRED}:${weekStart}:`;
}

function toPayout(entry: TechnicianLedgerEntry, weekStart: string) {
  return payoutTransferredSchema.parse({
    entryId: entry.id,
    technicianId: entry.technicianId,
    weekStart,
    amount: -entry.amount,
    transferredAt: entry.releasedAt?.toISOString(),
  });
}
