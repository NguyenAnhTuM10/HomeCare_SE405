import { buildDemandHeatmap, vietnamHour, type DemandRow } from './demand-heatmap';

const at = (iso: string) => new Date(iso);
const row = (lat: number, lng: number, iso: string, serviceId = 'svc-1'): DemandRow => ({
  serviceId,
  lat,
  lng,
  scheduledStart: at(iso),
});

describe('demand heatmap (HC-79)', () => {
  it('converts UTC to Vietnam hour (UTC+7)', () => {
    expect(vietnamHour(at('2026-12-20T01:30:00.000Z'))).toBe(8);
    expect(vietnamHour(at('2026-12-20T17:15:00.000Z'))).toBe(0);
  });

  it('groups completed bookings by nearest district, hour and 2-decimal grid cell', () => {
    const rows = [
      row(10.7769, 106.7009, '2026-12-20T01:00:00.000Z'), // Quận 1, 08:00 VN
      row(10.7771, 106.7012, '2026-12-20T01:30:00.000Z'), // cùng ô 10.78,106.70
      row(10.734, 106.721, '2026-12-20T03:00:00.000Z'), // Quận 7, 10:00 VN
      row(10.754, 106.663, '2026-12-20T17:00:00.000Z'), // Quận 5, 00:00 VN
    ];
    const result = buildDemandHeatmap(rows, 30);
    expect(result.days).toBe(30);
    expect(result.totalCompleted).toBe(4);
    expect(result.byHour[8]).toBe(2);
    expect(result.byHour[10]).toBe(1);
    expect(result.byHour[0]).toBe(1);
    expect(result.byHour).toHaveLength(24);
    expect(result.areas[0]).toMatchObject({ district: 'Quận 1', total: 2 });
    expect(result.areas[0]?.byHour[8]).toBe(2);
    expect(new Set(result.areas.map((a) => a.district))).toEqual(
      new Set(['Quận 1', 'Quận 7', 'Quận 5']),
    );
    expect(result.cells[0]).toMatchObject({
      gridKey: '10.78,106.70',
      district: 'Quận 1',
      count: 2,
    });
    expect(result.maxCellCount).toBe(2);
  });

  it('returns an empty 24-hour series when there are no completed bookings', () => {
    const result = buildDemandHeatmap([], 60);
    expect(result.totalCompleted).toBe(0);
    expect(result.maxCellCount).toBe(0);
    expect(result.areas).toEqual([]);
    expect(result.cells).toEqual([]);
    expect(result.byHour).toEqual(Array(24).fill(0));
  });
});
