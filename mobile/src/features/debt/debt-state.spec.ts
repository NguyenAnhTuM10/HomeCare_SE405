import { warningLevel, canOpenCheckout } from './debt-state';

describe('technician debt', () => {
  it('uses the configured limit and keeps suspended technicians warned until restored', () => {
    expect(warningLevel(0, 300000, false)).toBe('clear');
    expect(warningLevel(-159999, 200000, false)).toBe('debt');
    expect(warningLevel(-160000, 200000, false)).toBe('near');
    expect(warningLevel(-200000, 200000, false)).toBe('near');
    expect(warningLevel(-1, 200000, true)).toBe('suspended');
  });
});

describe('gateway session', () => {
  it('does not reopen expired or settled sessions on replay', () => {
    const expiresAt = new Date(5000).toISOString();
    expect(canOpenCheckout({ status: 'PENDING', expiresAt }, 4999)).toBe(true);
    expect(canOpenCheckout({ status: 'PENDING', expiresAt }, 5000)).toBe(false);
    expect(canOpenCheckout({ status: 'SUCCEEDED', expiresAt }, 1000)).toBe(false);
  });
});
