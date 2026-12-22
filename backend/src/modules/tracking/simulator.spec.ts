import { interpolate, simulateRoute } from '../../../scripts/simulate-route';

describe('HC-67', () => {
  const points = [
    { lat: 10.772, lng: 106.7 },
    { lat: 10.77, lng: 106.7 },
    { lat: 10.77, lng: 106.701 },
  ];
  const route = { bookingId: 'bf13e88a-36ba-45ca-8b57-d51a6137e8fa', points };
  it('visits each turn in order at bounded speed', () => {
    const path = [...interpolate(points)];
    expect(path[0]).toEqual(points[0]);
    expect(path[6]).toEqual(points[1]);
    expect(path[9]).toEqual(points[2]);
    for (let i = 1; i < path.length; i++)
      expect(
        Math.hypot(path[i].lat - path[i - 1].lat, path[i].lng - path[i - 1].lng) * 112000,
      ).toBeLessThanOrEqual(40);
  });
  it('rejects spoofed fields before sending requests', async () => {
    await expect(
      simulateRoute({ ...route, technicianId: route.bookingId }, 'token'),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      simulateRoute({ ...route, points: [points[0], { ...points[1], accuracy: 1 }] }, 'token'),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
