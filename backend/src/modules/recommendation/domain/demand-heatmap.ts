import type { DemandHeatmapArea, DemandHeatmapCell, DemandHeatmapResponse } from '@homecare/shared';
import { nearestDistrict } from './hcmc';

export interface DemandRow {
  serviceId: string;
  lat: number;
  lng: number;
  scheduledStart: Date;
}

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Giờ Việt Nam (UTC+7) của mốc thời gian, 0..23. */
export function vietnamHour(date: Date): number {
  return new Date(date.getTime() + VN_OFFSET_MS).getUTCHours();
}

/** HC-79: gom lịch đã hoàn tất thành bản đồ nhiệt theo quận/huyện (gần tâm quận nhất) và giờ. */
export function buildDemandHeatmap(rows: DemandRow[], days: number): DemandHeatmapResponse {
  const byHour = Array<number>(24).fill(0);
  const areas = new Map<string, DemandHeatmapArea>();
  const cells = new Map<string, DemandHeatmapCell>();

  for (const row of rows) {
    const hour = vietnamHour(row.scheduledStart);
    const district = nearestDistrict(row.lat, row.lng).name;
    const lat = Math.round(row.lat * 100) / 100;
    const lng = Math.round(row.lng * 100) / 100;
    const gridKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;

    byHour[hour] = (byHour[hour] ?? 0) + 1;
    let area = areas.get(district);
    if (!area) {
      area = { district, total: 0, byHour: Array<number>(24).fill(0) };
      areas.set(district, area);
    }
    area.total += 1;
    area.byHour[hour] = (area.byHour[hour] ?? 0) + 1;

    const cellKey = `${district}|${gridKey}`;
    const cell = cells.get(cellKey);
    if (cell) cell.count += 1;
    else cells.set(cellKey, { gridKey, lat, lng, district, count: 1 });
  }

  const sortedCells = [...cells.values()].sort(
    (a, b) =>
      b.count - a.count ||
      a.district.localeCompare(b.district) ||
      a.gridKey.localeCompare(b.gridKey),
  );
  return {
    generatedAt: new Date().toISOString(),
    days,
    totalCompleted: rows.length,
    maxCellCount: sortedCells[0]?.count ?? 0,
    byHour,
    areas: [...areas.values()].sort(
      (a, b) => b.total - a.total || a.district.localeCompare(b.district),
    ),
    cells: sortedCells,
  };
}
