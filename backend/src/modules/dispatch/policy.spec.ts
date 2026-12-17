import { cutoffAt, expiresAt } from './policy';
describe('HC-56', () => {
  const start = new Date(7200000);
  it.each([
    [true, 90000],
    [false, 600000],
  ] as const)('emergency=%s', (urgent, ttl) => {
    expect(expiresAt(start, urgent, 100).getTime()).toBe(100 + ttl);
  });
  it('caps the last offer one hour before start', () => {
    expect(cutoffAt(start)).toBe(3600000);
    expect(expiresAt(start, false, 3599999).getTime()).toBe(3600000);
  });
});
