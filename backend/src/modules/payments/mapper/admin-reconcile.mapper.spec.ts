import type {
  Payment,
  PaymentEvent,
  Refund,
  TechnicianLedgerEntry,
} from '../../../generated/prisma/client';
import {
  toAdminLedgerItem,
  toAdminPayment,
  toAdminPaymentEvent,
  toAdminRefund,
} from './admin-reconcile.mapper';

const now = new Date('2026-12-22T03:00:00.000Z');

describe('admin reconcile mapper', () => {
  it('maps a payment with ISO timestamps and original VND amount', () => {
    const row = {
      id: 'p1',
      bookingId: 'b1',
      debtId: null,
      amount: 250_000,
      currency: 'VND',
      method: 'GATEWAY',
      provider: 'mock-vnpay',
      status: 'SUCCEEDED',
      txnRef: 'TX1',
      providerTxnNo: '123',
      idempotencyKey: null,
      paidAt: now,
      expiresAt: now,
      createdAt: now,
      updatedAt: now,
    } as Payment;
    expect(toAdminPayment(row)).toEqual({
      id: 'p1',
      bookingId: 'b1',
      debtId: null,
      amount: 250_000,
      currency: 'VND',
      method: 'GATEWAY',
      provider: 'mock-vnpay',
      status: 'SUCCEEDED',
      txnRef: 'TX1',
      providerTxnNo: '123',
      paidAt: now.toISOString(),
      expiresAt: now.toISOString(),
      createdAt: now.toISOString(),
    });
  });

  it('keeps invalid-signature payment events and their payload', () => {
    const row = {
      id: 'e1',
      paymentId: null,
      provider: 'mock-vnpay',
      kind: 'ipn',
      payload: { vnp_ResponseCode: '00' },
      signatureValid: false,
      createdAt: now,
    } as PaymentEvent;
    expect(toAdminPaymentEvent(row)).toEqual({
      id: 'e1',
      paymentId: null,
      provider: 'mock-vnpay',
      kind: 'ipn',
      payload: { vnp_ResponseCode: '00' },
      signatureValid: false,
      createdAt: now.toISOString(),
    });
  });

  it('maps refund status, reason and nullable success fields', () => {
    const row = {
      id: 'r1',
      paymentId: 'p1',
      amount: 50_000,
      reason: 'Khách báo lỗi',
      status: 'PENDING',
      actorId: 'a1',
      idempotencyKey: null,
      disputeId: null,
      recoverTechnician: true,
      providerRefundRef: null,
      voucherCode: null,
      succeededAt: null,
      createdAt: now,
    } as Refund;
    expect(toAdminRefund(row)).toMatchObject({
      id: 'r1',
      amount: 50_000,
      status: 'PENDING',
      recoverTechnician: true,
      succeededAt: null,
      createdAt: now.toISOString(),
    });
  });

  it('adds technician display data to ledger entries and handles missing users', () => {
    const row = {
      id: 'l1',
      technicianId: 't1',
      bookingId: null,
      paymentId: null,
      kind: 'PAYOUT',
      amount: -100_000,
      originalAmount: null,
      status: 'AVAILABLE',
      availableAt: now,
      releasedAt: now,
      sourceKey: 'ledger.payout_transferred:2026-12-21:t1',
      createdAt: now,
      updatedAt: now,
    } as TechnicianLedgerEntry;
    expect(
      toAdminLedgerItem(row, { fullName: 'Nguyễn Văn A', technicianCode: 'TECH-001' }),
    ).toMatchObject({
      technicianName: 'Nguyễn Văn A',
      technicianCode: 'TECH-001',
      amount: -100_000,
      status: 'AVAILABLE',
    });
    expect(toAdminLedgerItem(row, null).technicianName).toBeNull();
  });
});
