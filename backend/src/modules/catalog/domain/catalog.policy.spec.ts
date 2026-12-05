import { isVoucherRedeemable } from './catalog.policy';

describe('isVoucherRedeemable', () => {
  const now = new Date('2026-06-15T00:00:00Z');
  const base = {
    startsAt: new Date('2026-06-01T00:00:00Z'),
    endsAt: new Date('2026-07-01T00:00:00Z'),
    usageLimit: 10 as number | null,
    usedCount: 0,
  };

  it('accepts a voucher inside its window with uses left', () => {
    expect(isVoucherRedeemable(base, now)).toBe(true);
  });

  it('includes the start instant and excludes the end instant', () => {
    expect(isVoucherRedeemable(base, base.startsAt)).toBe(true);
    expect(isVoucherRedeemable(base, base.endsAt)).toBe(false);
  });

  it('rejects vouchers that have not started or have expired', () => {
    expect(isVoucherRedeemable(base, new Date('2026-05-31T23:59:59Z'))).toBe(false);
    expect(isVoucherRedeemable(base, new Date('2026-07-02T00:00:00Z'))).toBe(false);
  });

  it('rejects a voucher whose usage limit is reached', () => {
    expect(isVoucherRedeemable({ ...base, usedCount: 9 }, now)).toBe(true);
    expect(isVoucherRedeemable({ ...base, usedCount: 10 }, now)).toBe(false);
    expect(isVoucherRedeemable({ ...base, usedCount: 11 }, now)).toBe(false);
  });

  it('treats a null limit as unlimited', () => {
    expect(isVoucherRedeemable({ ...base, usageLimit: null, usedCount: 99999 }, now)).toBe(true);
  });
});
