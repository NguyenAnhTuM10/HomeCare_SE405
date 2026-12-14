import { nextDispatchSuspended } from './dispatch-limit';

describe('dispatch debt limit', () => {
  it('suspends strictly below the limit and resumes only at zero', () => {
    expect(nextDispatchSuspended(-300_000, 300_000, false)).toBe(false);
    expect(nextDispatchSuspended(-300_001, 300_000, false)).toBe(true);
    expect(nextDispatchSuspended(-1, 300_000, true)).toBe(true);
    expect(nextDispatchSuspended(0, 300_000, true)).toBe(false);
  });
});
