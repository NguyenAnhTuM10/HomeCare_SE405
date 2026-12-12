import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { LedgerRepository } from '../repository/ledger.repository';
import { DispatchLimitService } from './dispatch-limit.service';

/** Reconcile old HC-77 balances when a worker first starts after the HC-107 deployment. */
@Injectable()
export class DispatchLimitBootstrapService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerRepository,
    private readonly dispatchLimit: DispatchLimitService,
  ) {}

  async onModuleInit(): Promise<void> {
    const debtors = await this.prisma.technicianLedgerEntry.groupBy({
      by: ['technicianId'],
      where: { status: 'AVAILABLE' },
      _sum: { amount: true },
      having: { amount: { _sum: { lt: -this.dispatchLimit.debtLimit } } },
    });
    for (const { technicianId } of debtors) {
      await this.prisma.$transaction(async (tx) => {
        await this.ledger.lockTechnician(technicianId, tx);
        await this.dispatchLimit.reconcile(technicianId, tx);
      });
    }
  }
}
