/**
 * HC-130: tổng hợp giao dịch và sổ cái cho trang quản trị từ cùng một snapshot PostgreSQL.
 */
import { Injectable } from '@nestjs/common';
import {
  paymentMismatchSchema,
  type FinanceSummary,
  type FinanceSummaryQuery,
} from '@homecare/shared';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CustomerDebtService } from '../../customer-debts';
import { LedgerRepository } from '../repository/ledger.repository';
import { PaymentRepository } from '../repository/payment.repository';
import { RefundRepository } from '../repository/refund.repository';
import { PayoutService } from './payout.service';

@Injectable()
export class FinanceSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentRepository,
    private readonly refunds: RefundRepository,
    private readonly ledger: LedgerRepository,
    private readonly payouts: PayoutService,
    private readonly debts: CustomerDebtService,
  ) {}

  // HC-128: chuẩn hóa Decimal về VND cho admin, không gửi dữ liệu callback.
  async listMismatches(limit: number) {
    const rows = await this.payments.listMismatches(limit);
    return rows.map((row) =>
      paymentMismatchSchema.parse({
        ...row,
        receivedAmount: Number(row.receivedAmount),
        createdAt: row.createdAt.toISOString(),
      }),
    );
  }

  // Truyền cùng transaction qua từng module để các tổng không lệch khi có ghi đồng thời.
  summarize(query: FinanceSummaryQuery): Promise<FinanceSummary> {
    const from = new Date(query.from);
    const to = new Date(query.to);
    return this.prisma.$transaction(
      async (tx) => {
        const now = new Date();
        // Chạy tuần tự vì transaction tương tác dùng chung một kết nối.
        const collectedByMethod = await this.payments.collectedByMethod(from, to, tx);
        const refunded = await this.refunds.succeededTotals(from, to, tx);
        const technicianShare = await this.ledger.sumTechnicianShare(from, to, tx);
        const { eligible } = await this.payouts.weeklyBalances(now, tx);
        const technicianDebt = await this.ledger.negativeBalanceTotals(tx);
        const customerDebt = await this.debts.openTotals(tx);
        const invalidCallbacks = await this.payments.countInvalidCallbacks(from, to, tx);

        // Doanh thu gộp gồm cả tiền mặt và cổng, nên trừ tiền hoàn và phần KTV để ra phần sàn.
        const gateway = collectedByMethod.find(({ method }) => method === 'GATEWAY');
        const cash = collectedByMethod.find(({ method }) => method === 'CASH');
        const collected = {
          gateway: gateway?._sum.amount ?? 0,
          cash: cash?._sum.amount ?? 0,
          total: (gateway?._sum.amount ?? 0) + (cash?._sum.amount ?? 0),
          count: (gateway?._count._all ?? 0) + (cash?._count._all ?? 0),
        };
        return {
          ...query,
          collected,
          refunded,
          technicianShare,
          platformCommission: collected.total - refunded.total - technicianShare,
          // Báo cáo lấy toàn bộ số dư đủ điều kiện, kể cả phần vượt giới hạn một lần chuyển.
          payoutsPending: {
            total: eligible.reduce((total, { available }) => total + available, 0),
            technicians: eligible.length,
          },
          technicianDebt,
          customerDebt,
          invalidCallbacks,
          mismatched: await this.payments.countMismatches(from, to, tx),
          generatedAt: now.toISOString(),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
