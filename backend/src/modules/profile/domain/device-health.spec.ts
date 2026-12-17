import { computeDeviceHealth, normalizeCycleDays } from './device-health';

const NOW = new Date('2026-12-13T00:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

describe('computeDeviceHealth (ACC-5)', () => {
  it('gives a brand-new device full health and a next service date from its cycle', () => {
    const health = computeDeviceHealth({
      lastServicedAt: null,
      createdAt: NOW,
      cycleDays: 90,
      now: NOW,
    });

    expect(health).toMatchObject({
      score: 100,
      tone: 'emerald',
      status: 'Hoạt động tốt',
      lastServiceAt: null,
      daysSinceService: 0,
      overdueDays: 0,
      cycleDays: 90,
    });
    expect(health.nextServiceAt.toISOString()).toBe('2027-03-13T00:00:00.000Z');
  });

  it('does not accept a customer-entered score: the score only depends on elapsed days and the cycle', () => {
    const health = computeDeviceHealth({
      lastServicedAt: daysAgo(15),
      createdAt: daysAgo(400),
      cycleDays: 90,
      now: NOW,
    });

    // 15/90 * 55 = 9.17 -> 91, matching the prototype's seeded air conditioner.
    expect(health.score).toBe(91);
    expect(health.status).toBe('Hoạt động tốt');
  });

  it('degrades faster for a device that is past its cycle and flags overdue days', () => {
    const health = computeDeviceHealth({
      lastServicedAt: daysAgo(183),
      createdAt: daysAgo(500),
      cycleDays: 180,
      now: NOW,
    });

    // 183/180 * 55 = 55.9 -> 44; three days past the 180-day cycle.
    expect(health).toMatchObject({
      score: 44,
      tone: 'rose',
      status: 'Cần kiểm tra',
      overdueDays: 3,
    });
  });

  it('clamps the score at 20 for very old maintenance', () => {
    const health = computeDeviceHealth({
      lastServicedAt: daysAgo(10_000),
      createdAt: daysAgo(10_000),
      cycleDays: 90,
      now: NOW,
    });

    expect(health.score).toBe(20);
  });

  it('falls back to 180 days for an unknown cycle', () => {
    expect(normalizeCycleDays(0)).toBe(180);
    expect(normalizeCycleDays(-10)).toBe(180);
    expect(normalizeCycleDays(Number.NaN)).toBe(180);
    expect(normalizeCycleDays(90.4)).toBe(90);
  });
});
