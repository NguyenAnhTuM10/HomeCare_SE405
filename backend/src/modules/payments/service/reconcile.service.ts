/**
 * HC-61: đọc dữ liệu đối soát cho admin. Không có phương thức ghi tiền ở đây: điều chỉnh chỉ
 * qua RefundService (hoàn tiền có lý do + audit) hoặc PayoutService (bút toán chi trả tuần).
 */
import { Injectable } from '@nestjs/common';
import type {
  AdminLedgerItem,
  AdminLedgerQuery,
  AdminPage,
  AdminPaymentEventsQuery,
  AdminPaymentItem,
  AdminPaymentsQuery,
  AdminRefundItem,
  AdminRefundsQuery,
  AdminWeeklyPayouts,
} from '@homecare/shared';
import { UserDirectoryService } from '../../identity';
import {
  toAdminLedgerItem,
  toAdminPayment,
  toAdminPaymentEvent,
  toAdminRefund,
} from '../mapper/admin-reconcile.mapper';
import { LedgerRepository } from '../repository/ledger.repository';
import { PaymentRepository } from '../repository/payment.repository';
import { RefundRepository } from '../repository/refund.repository';
import { PayoutService } from './payout.service';

@Injectable()
export class ReconcileService {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly refunds: RefundRepository,
    private readonly ledger: LedgerRepository,
    private readonly payouts: PayoutService,
    private readonly directory: UserDirectoryService,
  ) {}

  async listPayments(query: AdminPaymentsQuery): Promise<AdminPage<AdminPaymentItem>> {
    const [rows, total] = await this.payments.findAdminPage(query);
    return { items: rows.map(toAdminPayment), page: query.page, pageSize: query.pageSize, total };
  }

  async listPaymentEvents(
    query: AdminPaymentEventsQuery,
  ): Promise<AdminPage<ReturnType<typeof toAdminPaymentEvent>>> {
    const [rows, total] = await this.payments.findAdminEventsPage(query);
    return {
      items: rows.map(toAdminPaymentEvent),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async listRefunds(query: AdminRefundsQuery): Promise<AdminPage<AdminRefundItem>> {
    const [rows, total] = await this.refunds.findAdminPage(query);
    return { items: rows.map(toAdminRefund), page: query.page, pageSize: query.pageSize, total };
  }

  async listLedger(query: AdminLedgerQuery): Promise<AdminPage<AdminLedgerItem>> {
    const [rows, total] = await this.ledger.findAdminPage(query);
    const names = await this.technicianNames(rows.map((row) => row.technicianId));
    return {
      items: rows.map((row) => toAdminLedgerItem(row, names.get(row.technicianId) ?? null)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** HC-61: danh sách chi trả tuần kèm tên KTV; chỉ gồm số dư khả dụng dương và đã chuyển. */
  async listWeeklyPayouts(): Promise<AdminWeeklyPayouts> {
    const payouts = await this.payouts.list();
    const names = await this.technicianNames([
      ...payouts.eligible.map((item) => item.technicianId),
      ...payouts.transferred.map((item) => item.technicianId),
    ]);
    const nameOf = (technicianId: string) => names.get(technicianId) ?? null;
    return {
      weekStart: payouts.weekStart,
      eligible: payouts.eligible.map((item) => ({
        ...item,
        technicianName: nameOf(item.technicianId)?.fullName ?? null,
        technicianCode: nameOf(item.technicianId)?.technicianCode ?? null,
      })),
      transferred: payouts.transferred.map((item) => ({
        ...item,
        technicianName: nameOf(item.technicianId)?.fullName ?? null,
        technicianCode: nameOf(item.technicianId)?.technicianCode ?? null,
      })),
    };
  }

  private async technicianNames(ids: string[]) {
    const unique = [...new Set(ids)];
    if (unique.length === 0)
      return new Map<string, { fullName: string; technicianCode: string | null }>();
    const users = await this.directory.techniciansByIds(unique);
    return new Map(
      users.map((user) => [
        user.id,
        { fullName: user.fullName, technicianCode: user.technicianCode },
      ]),
    );
  }
}
