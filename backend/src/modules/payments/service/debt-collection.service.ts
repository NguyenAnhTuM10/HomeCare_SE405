/**
 * Layer service HC-106: phần thu nợ cần biết booking và payment (báo chưa thu được, tất toán sau IPN).
 * Sổ nợ thuộc module customer-debts; ở đây chỉ điều phối giữa booking, payment và sổ nợ.
 */
import { Injectable } from '@nestjs/common';
import {
  paymentCancellationFeeConfirmedSchema,
  type CustomerDebtDetail,
  type CustomerDebtListResponse,
  type ReportableUncollectedResponse,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { CustomerDebt, Payment } from '../../../generated/prisma/client';
import { BookingQueryService } from '../../booking';
import { CustomerDebtService } from '../../customer-debts';
import { toCustomerDebtDetail } from '../mapper/customer-debt.mapper';
import { PaymentRepository } from '../repository/payment.repository';

const REPORT_DELAY_MS = 24 * 60 * 60_000;

@Injectable()
export class DebtCollectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly debts: CustomerDebtService,
    private readonly bookings: BookingQueryService,
    private readonly payments: PaymentRepository,
    private readonly outbox: OutboxService,
  ) {}

  async listMine(customerId: string): Promise<CustomerDebtListResponse> {
    return { debts: (await this.debts.listOpen(customerId)).map(toCustomerDebtDetail) };
  }

  async listReportable(technicianId: string): Promise<ReportableUncollectedResponse> {
    const cutoff = new Date(Date.now() - REPORT_DELAY_MS);
    const candidates = await this.bookings.listUncollectedForTechnician(technicianId, cutoff);
    if (!candidates.length) return { bookings: [] };
    const bookingIds = candidates.map((row) => row.bookingId);
    // Ẩn lịch đã thành nợ hoặc đang có một khoản thu chờ xử lý (tiền mặt, cổng còn hạn).
    const [reported, pending] = await Promise.all([
      this.debts.findReportedBookingIds(bookingIds),
      this.payments.findBookingIdsAwaitingPayment(bookingIds, new Date()),
    ]);
    const bookings = candidates
      .filter((row) => row.total > 0 && !reported.has(row.bookingId) && !pending.has(row.bookingId))
      .map((row) => ({ ...row, workDoneAt: row.workDoneAt.toISOString() }));
    return { bookings };
  }

  async reportUncollected(bookingId: string, technicianId: string): Promise<CustomerDebtDetail> {
    return this.prisma.$transaction(async (tx) => {
      // Khóa booking trước (thứ tự booking → payment → khách) rồi mới xét các khoản đang chờ,
      // để KTV không báo nợ đúng lúc khách đang trả tiền.
      const booking = await this.bookings.getUncollectedContext(bookingId, technicianId, tx);
      const now = new Date();
      if (!booking.workDoneAt || booking.workDoneAt.getTime() + REPORT_DELAY_MS > now.getTime()) {
        throw AppException.conflict(
          'PAYMENT_NOT_ALLOWED',
          'Chưa đủ 24 giờ từ khi hoàn thành công việc',
        );
      }
      if (booking.total <= 0) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt không có khoản tiền cần thu');
      }
      if (await this.payments.findActiveGateway(bookingId, now, tx)) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt đang thanh toán qua cổng');
      }
      const debt = await this.debts.reportUnpaidService(
        { customerId: booking.customerId, bookingId, technicianId, amount: booking.total },
        tx,
      );
      return toCustomerDebtDetail(debt);
    });
  }

  // ADR-0009: chỉ luồng xác nhận cổng gọi trong transaction đã khóa booking rồi payment.
  // Nợ dịch vụ còn OPEN thì không nhận tiền mặt (CashPaymentService chặn từ đầu).
  async settlePayment(
    payment: Payment,
    paidAt: Date,
    tx: DbClient,
  ): Promise<'duplicate' | 'complete' | 'fee'> {
    const debt = payment.debtId
      ? await this.debts.getById(payment.debtId, tx)
      : await this.debts.findUnpaidService(payment.bookingId, tx);
    if (!debt) return 'complete';
    if (debt.status === 'PAID') return 'duplicate';
    if (debt.amount !== payment.amount || debt.bookingId !== payment.bookingId) {
      throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Giao dịch không khớp khoản nợ');
    }
    if (!(await this.debts.markPaid(debt, payment.id, paidAt, tx))) return 'duplicate';
    await this.announceFee(debt, payment.id, paidAt, tx);

    // Phí hủy muộn thuộc lịch đã CANCELLED nên trả xong không được chuyển lịch sang COMPLETED.
    return debt.kind === 'UNPAID_SERVICE' ? 'complete' : 'fee';
  }

  /**
   * Hủy muộn lịch đã trả trước: lấy phí ngay từ tiền HomeCare đang giữ, khách không phải mở cổng trả thêm lần nữa.
   * Trả về số tiền đã giữ lại; 0 khi không có phí, phí đã trả, hoặc trừ phí xong không còn gì để hoàn
   * (khi đó hoàn đủ và phí vẫn là nợ, vì khoản hoàn chính là dấu chặn sự kiện phát lại).
   */
  async settleFeeFromPrepaid(payment: Payment, paidAt: Date, tx: DbClient): Promise<number> {
    const debt = await this.debts.findCancellationFee(payment.bookingId, tx);
    if (!debt || debt.amount >= payment.amount) return 0;
    if (!(await this.debts.markPaid(debt, payment.id, paidAt, tx))) return 0;
    await this.announceFee(debt, payment.id, paidAt, tx);
    return debt.amount;
  }

  /** Khách trả phí hủy muộn thì worker mới ghi có phần của KTV vào sổ cái. */
  private async announceFee(debt: CustomerDebt, paymentId: string, paidAt: Date, tx: DbClient) {
    if (debt.kind !== 'LATE_CANCELLATION' || !debt.technicianId || debt.technicianShare <= 0)
      return;
    const payload = paymentCancellationFeeConfirmedSchema.parse({
      paymentId,
      bookingId: debt.bookingId,
      amount: debt.amount,
      technicianId: debt.technicianId,
      technicianShare: debt.technicianShare,
      paidAt: paidAt.toISOString(),
    });
    await this.outbox.enqueue(tx, {
      type: 'payment.cancellation_fee_confirmed',
      aggregateType: 'payment',
      aggregateId: paymentId,
      payload,
    });
  }
}
