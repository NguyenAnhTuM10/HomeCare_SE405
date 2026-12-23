/**
 * Unit test HC-36/HC-105: kiểm thứ tự xét kết quả cổng dưới khóa và ranh giới hết hạn.
 */
import type { GatewayResult } from './gateway-result';
import { decideSettlement, type SettlementTarget } from './settlement.policy';

const now = new Date('2026-12-07T12:00:00Z');
const pending = {
  status: 'PENDING',
  amount: 150_000,
  expiresAt: new Date(now.getTime() + 1),
  providerTxnNo: null,
} satisfies SettlementTarget;
const paid = {
  txnRef: 'HC36',
  amount: pending.amount,
  providerTxnNo: '123',
  outcome: 'paid',
  responseCode: '00',
} satisfies GatewayResult;

describe('decideSettlement', () => {
  // PAY-7: kiểm số tiền trước kết quả cuối, kể cả khi cùng mã hay đã ghi nhận lần thu khác.
  it('checks amount before deciding whether a completed payment was sent again', () => {
    const succeeded = { ...pending, status: 'SUCCEEDED', providerTxnNo: '456' } as const;
    expect(decideSettlement(succeeded, { ...paid, amount: 1 }, now)).toEqual({
      kind: 'mismatch',
      mismatch: 'AMOUNT',
    });
    expect(
      decideSettlement({ ...succeeded, providerTxnNo: paid.providerTxnNo }, paid, now),
    ).toEqual({
      kind: 'ignored',
    });
  });

  // Tiền đến muộn vẫn được ghi nhận, còn kết quả không thành công để job đóng lượt chờ.
  it.each(['PENDING', 'EXPIRED'] as const)('accepts a late debit for %s', (status) => {
    const late = { ...pending, status, expiresAt: now };
    expect(decideSettlement(late, paid, now)).toEqual({ kind: 'apply', status: 'SUCCEEDED' });
    expect(decideSettlement(late, { ...paid, outcome: 'cancelled' }, now)).toEqual({
      kind: 'ignored',
    });
  });

  // Cổng báo cần kiểm tra vẫn ghi sai lệch khi lượt đã chốt, vì có thể đã trừ tiền.
  it('holds a reported review before checking the terminal state', () => {
    const review = { ...paid, outcome: 'review' } as const;
    expect(decideSettlement({ ...pending, status: 'SUCCEEDED' }, review, now)).toEqual({
      kind: 'mismatch',
      mismatch: 'REVIEW',
    });
  });

  // Lượt đã hủy hoặc thất bại giữ nguyên, nhưng khoản đã thu muộn cần admin xem lại.
  it.each(['FAILED', 'CANCELLED'] as const)('preserves final %s but flags a debit', (status) => {
    const final = { ...pending, status };
    expect(decideSettlement(final, { ...paid, outcome: 'declined' }, now)).toEqual({
      kind: 'ignored',
    });
    expect(decideSettlement(final, paid, now)).toEqual({ kind: 'mismatch', mismatch: 'REVIEW' });
  });

  it.each([
    ['paid', 'SUCCEEDED'],
    ['declined', 'FAILED'],
    ['cancelled', 'CANCELLED'],
  ] as const)('applies %s as %s', (outcome, status) => {
    expect(decideSettlement(pending, { ...paid, outcome }, now)).toEqual({ kind: 'apply', status });
  });

  // Chỉ khoản đã thu hoặc đã hoàn với mã khác mới là thu trùng. Dữ liệu cũ thiếu mã vẫn bỏ qua.
  describe.each(['SUCCEEDED', 'REFUNDED'] as const)('%s', (status) => {
    it('records another paid transaction with the same amount', () => {
      expect(decideSettlement({ ...pending, status, providerTxnNo: '456' }, paid, now)).toEqual({
        kind: 'mismatch',
        mismatch: 'DOUBLE_PAYMENT',
      });
    });

    it.each([paid.providerTxnNo, null])(
      'ignores a debit with stored reference %s',
      (providerTxnNo) => {
        expect(decideSettlement({ ...pending, status, providerTxnNo }, paid, now)).toEqual({
          kind: 'ignored',
        });
      },
    );

    it('records an amount mismatch before comparing references', () => {
      expect(
        decideSettlement({ ...pending, status, providerTxnNo: '456' }, { ...paid, amount: 1 }, now),
      ).toEqual({
        kind: 'mismatch',
        mismatch: 'AMOUNT',
      });
    });

    it('ignores a declined transaction even with a different reference', () => {
      expect(
        decideSettlement(
          { ...pending, status, providerTxnNo: '456' },
          { ...paid, outcome: 'declined' },
          now,
        ),
      ).toEqual({
        kind: 'ignored',
      });
    });
  });
});
