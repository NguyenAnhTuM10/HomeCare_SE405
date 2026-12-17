/**
 * Unit test HC-57 kiểm công thức ADR-0009 mục 3 và hai biên của chính sách giải ngân.
 */
import {
  canReleaseEarning,
  computeCancellationFeeShare,
  computeCashSettlement,
  computeEarning,
  earningAvailableAt,
} from './earning';

describe('earning policy', () => {
  // Voucher do sàn tài trợ, đầu vào chỉ gồm G và hoa hồng; làm tròn xuống đến đồng.
  it.each([
    [100_000, 2_000, 80_000],
    [101, 2_000, 80],
    [101, 0, 101],
    [101, 10_000, 0],
    [2_147_483_647, 2_000, 1_717_986_917],
  ])('calculates the earning on service amount %i with %i bp', (amount, rate, expected) => {
    expect(computeEarning(amount, rate)).toBe(expected);
  });

  it.each([
    [160_000, 215_000, -55_000],
    [160_000, 160_000, 0],
    [160_000, 135_000, 25_000],
    [160_000, 0, 160_000],
  ])('settles cash earning %i against the collected amount %i', (earning, collected, expected) => {
    expect(computeCashSettlement(earning, collected)).toBe(expected);
  });

  it.each([
    [30_000, 24_000],
    [30_001, 24_001],
    [30_003, 24_002],
    [2_147_483_647, 1_717_986_918],
  ])('credits the rounded 80 percent share of a paid late fee of %i', (fee, expected) => {
    expect(computeCancellationFeeShare(fee)).toBe(expected);
  });

  // Hạn giữ tính từ lúc thu tiền, có hiệu lực đến đúng biên 24 giờ.
  it('allows timed release at the exact deadline', () => {
    const availableAt = earningAvailableAt('2026-12-07T12:30:00.000Z');
    const entry = { status: 'PENDING', availableAt } as const;
    expect(availableAt.toISOString()).toBe('2026-12-08T12:30:00.000Z');
    expect(canReleaseEarning(entry, new Date(availableAt.getTime() - 1), 'TIMER')).toBe(false);
    expect(canReleaseEarning(entry, availableAt, 'TIMER')).toBe(true);
  });

  // Khách xác nhận bỏ qua hạn chờ, nhưng HELD và AVAILABLE không thể chuyển lần nữa.
  it('only allows pending earnings to be released early', () => {
    const now = new Date('2026-12-07T12:30:00.000Z');
    const availableAt = earningAvailableAt(now.toISOString());
    expect(canReleaseEarning({ status: 'PENDING', availableAt }, now, 'SATISFACTION')).toBe(true);
    expect(canReleaseEarning({ status: 'HELD', availableAt }, now, 'SATISFACTION')).toBe(false);
    expect(canReleaseEarning({ status: 'HELD', availableAt }, availableAt, 'TIMER')).toBe(false);
    expect(canReleaseEarning({ status: 'AVAILABLE', availableAt }, availableAt, 'TIMER')).toBe(
      false,
    );
  });
});
