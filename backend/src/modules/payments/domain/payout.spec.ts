import { payoutAmount, payoutBalanceRevision, payoutWeekStart } from './payout';

describe('weekly payout policy', () => {
  it('starts the week on Monday at midnight in Vietnam', () => {
    expect(payoutWeekStart(new Date('2026-12-13T16:59:59.999Z'))).toBe('2026-12-07');
    expect(payoutWeekStart(new Date('2026-12-13T17:00:00.000Z'))).toBe('2026-12-14');
  });

  it.each([
    [-55_000, 0],
    [0, 0],
    [1, 1],
    [2_147_483_647, 2_147_483_647],
    [2_147_483_648, 2_147_483_647],
  ])('calculates the largest valid payout from available balance %i', (balance, expected) => {
    expect(payoutAmount(balance)).toBe(expected);
  });

  it('ties a balance revision to the week, technician and amount', () => {
    const revision = payoutBalanceRevision('2026-12-14', 'technician-a', 40_000);
    expect(payoutBalanceRevision('2026-12-14', 'technician-a', 40_000)).toBe(revision);
    expect(payoutBalanceRevision('2026-12-21', 'technician-a', 40_000)).not.toBe(revision);
    expect(payoutBalanceRevision('2026-12-14', 'technician-b', 40_000)).not.toBe(revision);
    expect(payoutBalanceRevision('2026-12-14', 'technician-a', 39_999)).not.toBe(revision);
  });
});
