// Unit test HC-63: CashDisputeService mở đúng một khiếu nại CASH_MISMATCH dù sự kiện payment.cash_disputed phát lại.
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../../generated/prisma/client';
import { CashDisputeService } from './cash-dispute.service';

const payload = () => ({
  paymentId: randomUUID(),
  bookingId: randomUUID(),
  customerId: randomUUID(),
  technicianId: randomUUID(),
});

const setup = (existing: unknown = null) => {
  const tx = {};
  const prisma = {
    $transaction: jest.fn((fn: (t: object) => unknown) => fn(tx)),
    auditLog: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const disputes = {
    findByPaymentId: jest.fn().mockResolvedValue(existing),
    findActiveByBooking: jest.fn().mockResolvedValue({ id: randomUUID() }),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const opener = { open: jest.fn().mockResolvedValue({}) };
  const service = new CashDisputeService(
    prisma as never,
    disputes as never,
    opener as never,
    audit as never,
  );
  return { service, prisma, disputes, opener, audit, tx };
};

describe('CashDisputeService', () => {
  it('opens a CASH_MISMATCH dispute by the system with the payment id', async () => {
    const { service, opener, tx } = setup();
    const event = payload();
    await service.openForCashMismatch(event);
    expect(opener.open).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'CASH_MISMATCH',
        paymentId: event.paymentId,
        bookingId: event.bookingId,
        customerId: event.customerId,
        technicianId: event.technicianId,
        photoKeys: [],
      }),
      { id: null, role: null },
      tx,
    );
  });

  // Phát lại: đã có khiếu nại của giao dịch này thì không ghi gì.
  it('does nothing when the payment already has a dispute', async () => {
    const { service, prisma, opener } = setup({ id: randomUUID() });
    await service.openForCashMismatch(payload());
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(opener.open).not.toHaveBeenCalled();
  });

  const uniqueViolation = () =>
    new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test' });

  // Hai bản phát lại chạy đồng thời: bản thua gặp unique violation nhưng khiếu nại theo payment_id đã có,
  // nên bỏ qua im lặng, không ném lỗi (relay khỏi giao lại) và không ghi audit.
  it('swallows a unique violation raised by a concurrent replay of the same payment', async () => {
    const { service, opener, disputes, audit } = setup();
    opener.open.mockRejectedValue(uniqueViolation());
    disputes.findByPaymentId.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'x' });
    await expect(service.openForCashMismatch(payload())).resolves.toBeUndefined();
    expect(audit.record).not.toHaveBeenCalled();
  });

  // AC-F3: booking đã có khiếu nại đang mở nên khoản lệch tiền mặt bị gộp: phải audit để admin đối soát.
  it('audits a cash mismatch merged into an already open dispute, once per payment', async () => {
    const { service, opener, disputes, audit, prisma } = setup();
    const event = payload();
    opener.open.mockRejectedValue(uniqueViolation());
    await service.openForCashMismatch(event);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'dispute.cash_mismatch_merged',
        entityType: 'dispute',
        metadata: { paymentId: event.paymentId, bookingId: event.bookingId },
      }),
    );
    // Phát lại cùng paymentId: audit đã có nên không ghi lần hai.
    prisma.auditLog.findFirst.mockResolvedValue({ id: 'old' });
    await service.openForCashMismatch(event);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(disputes.findActiveByBooking).toHaveBeenCalledTimes(2);
  });

  it('rethrows other errors so the relay redelivers', async () => {
    const { service, opener } = setup();
    opener.open.mockRejectedValue(new Error('db down'));
    await expect(service.openForCashMismatch(payload())).rejects.toThrow('db down');
  });

  it('rejects a malformed payload', async () => {
    const { service } = setup();
    await expect(service.openForCashMismatch({ paymentId: 'x' })).rejects.toThrow();
  });
});
