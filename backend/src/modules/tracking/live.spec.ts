import { TrackingService } from './tracking.service';
import { liveTechniciansSchema } from '@homecare/shared';

describe('admin live map', () => {
  const job = {
    id: 'JOB',
    code: 'HC-1',
    status: 'EN_ROUTE',
    technician: { userId: 'tech', user: { fullName: 'An' } },
  };
  const mget = jest.fn();
  const service = new TrackingService(
    {} as never,
    { liveAssignments: jest.fn().mockResolvedValue([job]) } as never,
    { mget } as never,
    {} as never,
    {} as never,
  );
  const fix = { lat: 10, lng: 106, accuracy: 10, recordedAt: Date.now(), flagged: false };
  it.each([
    { flagged: true },
    { accuracy: null },
    { accuracy: 9999 },
    { recordedAt: Date.now() - 121000 },
  ])('excludes unreliable GPS %j', async (override) => {
    mget.mockResolvedValue([JSON.stringify({ last: { ...fix, ...override } })]);
    await expect(service.live()).resolves.toEqual([]);
  });
  it('reads only the assigned pair and rejects extra fields', async () => {
    mget.mockResolvedValue([JSON.stringify({ last: fix })]);
    const result = await service.live();
    expect(mget).toHaveBeenCalledWith('tracking:job:tech');
    expect(result).toEqual([
      {
        code: 'HC-1',
        name: 'An',
        status: 'EN_ROUTE',
        lat: 10,
        lng: 106,
        recordedAt: new Date(fix.recordedAt).toISOString(),
      },
    ]);
    expect(liveTechniciansSchema.safeParse([{ ...result[0], customerId: 'private' }]).success).toBe(
      false,
    );
  });
});
