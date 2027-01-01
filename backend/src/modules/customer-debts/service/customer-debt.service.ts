/**
 * Layer service HC-106: sổ nợ của khách (ghi nợ, kiểm nợ, đánh dấu đã trả).
 * booking gọi để chặn đặt lịch và ghi phí hủy muộn; payments gọi để báo chưa thu được và tất toán.
 * Mọi thay đổi đều ghi state + audit + outbox trong transaction của người gọi.
 */
import { Injectable } from '@nestjs/common';
import {
  customerDebtCreatedSchema,
  customerDebtPaidSchema,
  type BookingCancellationFeeAssessed,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { CustomerDebt } from '../../../generated/prisma/client';
import { CustomerDebtRepository } from '../repository/customer-debt.repository';

export type NewUnpaidServiceDebt = {
  customerId: string;
  bookingId: string;
  technicianId: string;
  amount: number;
};

@Injectable()
export class CustomerDebtService {
  constructor(
    private readonly debts: CustomerDebtRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  // LUẬT CHẶN ĐẶT LỊCH (PAY-3): khách còn BẤT KỲ khoản nợ OPEN nào — tiền dịch vụ chưa trả hoặc
  // phí hủy muộn/khách vắng — thì không được đặt lịch mới, không cần đợi "quá hạn".
  // Khi có tx, khóa theo khách trước rồi mới đọc, để khoản nợ đang ghi song song không bị bỏ sót.
  async hasOpenDebt(customerId: string, tx?: DbClient): Promise<boolean> {
    if (tx) await this.debts.lockCustomer(customerId, tx);
    return this.debts.hasOpen(customerId, tx);
  }

  // Phí hủy muộn thành nợ của khách ngay trong transaction hủy lịch (lúc đặt khách chưa trả gì).
  // Gọi lại cho cùng lịch không tạo thêm khoản nợ.
  async assessCancellationFee(fee: BookingCancellationFeeAssessed, tx: DbClient): Promise<void> {
    await this.debts.lockCustomer(fee.customerId, tx);
    if (await this.debts.findByBookingKind(fee.bookingId, 'LATE_CANCELLATION', tx)) return;
    const debt = await this.debts.create(
      {
        customerId: fee.customerId,
        bookingId: fee.bookingId,
        technicianId: fee.technicianId,
        kind: 'LATE_CANCELLATION',
        amount: fee.amount,
        technicianShare: fee.technicianShare,
      },
      tx,
    );
    await this.recordCreated(debt, null, null, tx);
  }

  // KTV báo "chưa thu được". Người gọi (payments) đã khóa booking và kiểm điều kiện; ở đây chỉ còn
  // khóa khách (đúng thứ tự booking → khách) và ghi nợ, mỗi lịch đúng một khoản.
  async reportUnpaidService(input: NewUnpaidServiceDebt, tx: DbClient): Promise<CustomerDebt> {
    await this.debts.lockCustomer(input.customerId, tx);
    const existing = await this.findUnpaidService(input.bookingId, tx);
    if (existing) return existing;
    const debt = await this.debts.create({ ...input, kind: 'UNPAID_SERVICE' }, tx);
    await this.recordCreated(debt, input.technicianId, 'TECHNICIAN', tx);
    return debt;
  }

  listOpen(customerId: string): Promise<CustomerDebt[]> {
    return this.debts.listOpen(customerId);
  }

  // HC-130: cung cấp tổng nợ qua service công khai, dùng chung snapshot với báo cáo payments.
  openTotals(tx: DbClient) {
    return this.debts.openTotals(tx);
  }

  findOwned(id: string, customerId: string, tx?: DbClient): Promise<CustomerDebt | null> {
    return this.debts.findOwned(id, customerId, tx);
  }

  async getById(id: string, tx: DbClient): Promise<CustomerDebt> {
    const debt = await this.debts.findById(id, tx);
    if (!debt) throw AppException.notFound('Không tìm thấy khoản nợ');
    return debt;
  }

  findUnpaidService(bookingId: string, tx?: DbClient): Promise<CustomerDebt | null> {
    return this.debts.findByBookingKind(bookingId, 'UNPAID_SERVICE', tx);
  }

  findCancellationFee(bookingId: string, tx: DbClient): Promise<CustomerDebt | null> {
    return this.debts.findByBookingKind(bookingId, 'LATE_CANCELLATION', tx);
  }

  // Các lịch đã được báo nợ dịch vụ, dùng để loại khỏi danh sách KTV còn báo được.
  async findReportedBookingIds(bookingIds: string[]): Promise<Set<string>> {
    const rows = await this.debts.findBookingIdsByKind(bookingIds, 'UNPAID_SERVICE');
    return new Set(rows.map(({ bookingId }) => bookingId));
  }

  lock(id: string, tx: DbClient): Promise<void> {
    return this.debts.lockById(id, tx);
  }

  // Tất toán sau IPN cổng hợp lệ. Trả false nếu khoản nợ đã trả trước đó (IPN lặp), khi đó không
  // ghi audit hay phát sự kiện lần nữa. Người gọi đã khóa booking và payment, khóa khách xin sau cùng.
  async markPaid(
    debt: CustomerDebt,
    paymentId: string,
    paidAt: Date,
    tx: DbClient,
  ): Promise<boolean> {
    await this.debts.lockCustomer(debt.customerId, tx);
    const updated = await this.debts.markPaid(debt.id, paidAt, tx);
    if (updated.count === 0) return false;
    await this.audit.record(
      {
        action: 'customer_debt.paid',
        entityType: 'customer_debt',
        entityId: debt.id,
        metadata: { bookingId: debt.bookingId, paymentId, amount: debt.amount },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'customer_debt.paid',
      aggregateType: 'customer_debt',
      aggregateId: debt.id,
      payload: customerDebtPaidSchema.parse({
        debtId: debt.id,
        bookingId: debt.bookingId,
        paymentId,
        paidAt: paidAt.toISOString(),
      }),
    });
    return true;
  }

  private async recordCreated(
    debt: CustomerDebt,
    actorId: string | null,
    actorRole: 'TECHNICIAN' | null,
    tx: DbClient,
  ): Promise<void> {
    const payload = customerDebtCreatedSchema.parse({
      debtId: debt.id,
      bookingId: debt.bookingId,
      customerId: debt.customerId,
      kind: debt.kind,
      amount: debt.amount,
    });
    await this.audit.record(
      {
        action: 'customer_debt.created',
        entityType: 'customer_debt',
        entityId: debt.id,
        actorId,
        actorRole,
        metadata: payload,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'customer_debt.created',
      aggregateType: 'customer_debt',
      aggregateId: debt.id,
      payload,
    });
  }
}
