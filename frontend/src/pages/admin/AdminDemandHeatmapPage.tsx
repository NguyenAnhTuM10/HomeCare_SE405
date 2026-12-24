import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Flame, RefreshCw } from 'lucide-react';
import type { DemandHeatmapResponse } from '@homecare/shared';
import { api } from '../../lib/api-client';
import { DemandMap } from './DemandMap';

const DAY_OPTIONS = [7, 30, 60, 180];
const SLOTS = ['0–3h', '3–6h', '6–9h', '9–12h', '12–15h', '15–18h', '18–21h', '21–24h'];

function slotCounts(byHour: number[]): number[] {
  return Array.from({ length: 8 }, (_, slot) =>
    [0, 1, 2].reduce((sum, offset) => sum + (byHour[slot * 3 + offset] ?? 0), 0),
  );
}

function heatColor(count: number, max: number): string {
  if (!count || !max) return '#f1f5f9';
  const alpha = 0.12 + 0.78 * (count / max);
  return `rgba(2, 132, 199, ${alpha.toFixed(2)})`;
}

export function AdminDemandHeatmapPage() {
  const [days, setDays] = useState(30);
  const heatmap = useQuery({
    queryKey: ['admin', 'demand-heatmap', days],
    queryFn: () => api<DemandHeatmapResponse>('/admin/demand-heatmap', { query: { days } }),
  });
  const data = heatmap.data;
  const maxAreaTotal = Math.max(1, ...(data?.areas.map((a) => a.total) ?? [0]));
  const maxSlot = Math.max(1, ...(data?.areas.flatMap((area) => slotCounts(area.byHour)) ?? [0]));
  const totalBySlot = data ? slotCounts(data.byHour) : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Bản đồ nhiệt nhu cầu</h1>
          <p className="text-sm text-slate-500">
            Lịch đã hoàn tất theo khu vực và khung giờ (giờ Việt Nam).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {DAY_OPTIONS.map((option) => (
            <button
              key={option}
              aria-pressed={days === option}
              onClick={() => setDays(option)}
              className={
                'rounded-lg border px-3 py-2 text-sm font-semibold ' +
                (days === option ? 'bg-sky-600 text-white' : 'bg-white')
              }
            >
              {option} ngày
            </button>
          ))}
          <button
            className="flex items-center gap-2 rounded-lg border bg-white px-4 py-2 text-sm font-semibold"
            onClick={() => void heatmap.refetch()}
          >
            <RefreshCw size={16} />
            Làm mới
          </button>
        </div>
      </div>

      {heatmap.isError ? (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700">
          Không tải được bản đồ nhiệt. Vui lòng làm mới.
        </p>
      ) : heatmap.isPending ? (
        <p>Đang tải…</p>
      ) : !data || data.totalCompleted === 0 ? (
        <p className="rounded-xl border bg-white p-5 text-slate-500">
          Chưa có lịch hoàn tất trong {data?.days ?? days} ngày gần đây.
        </p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold text-slate-500">Lịch hoàn tất</p>
              <p className="text-2xl font-bold">{data.totalCompleted}</p>
            </div>
            <div className="rounded-2xl border bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold text-slate-500">Khu vực có nhu cầu</p>
              <p className="text-2xl font-bold">{data.areas.length}</p>
            </div>
            <div className="rounded-2xl border bg-white p-4 shadow-sm">
              <p className="text-xs font-semibold text-slate-500">Ô nóng nhất</p>
              <p className="text-2xl font-bold">{data.maxCellCount} lịch</p>
            </div>
          </div>

          <div className="rounded-2xl border bg-white p-5 shadow-sm">
            <h2 className="mb-3 font-bold">Nơi khách đặt nhiều</h2>
            <DemandMap cells={data.cells} max={data.maxCellCount} />
            <p className="mt-3 text-xs text-slate-500">
              Vòng càng to và càng đỏ là càng nhiều lịch hoàn tất. Rê chuột để xem số lịch.
            </p>
          </div>

          <div className="overflow-x-auto rounded-2xl border bg-white p-5 shadow-sm">
            <h2 className="mb-3 flex items-center gap-2 font-bold">
              <Flame size={18} className="text-sky-600" />
              Nhu cầu theo khu vực × khung giờ
            </h2>
            <table className="w-full min-w-[760px] border-separate border-spacing-1 text-sm">
              <thead>
                <tr>
                  <th className="p-2 text-left font-semibold text-slate-500">Khu vực</th>
                  {SLOTS.map((slot) => (
                    <th key={slot} className="p-2 text-center font-semibold text-slate-500">
                      {slot}
                    </th>
                  ))}
                  <th className="p-2 text-right font-semibold text-slate-500">Tổng</th>
                </tr>
              </thead>
              <tbody>
                {data.areas.map((area) => {
                  const counts = slotCounts(area.byHour);
                  return (
                    <tr key={area.district}>
                      <td className="p-2 font-semibold">{area.district}</td>
                      {counts.map((count, index) => (
                        <td
                          key={SLOTS[index]}
                          title={`${area.district} · ${SLOTS[index]}: ${count} lịch`}
                          className={
                            'rounded-lg p-2 text-center font-semibold ' +
                            (count > maxSlot * 0.6 ? 'text-white' : 'text-slate-700')
                          }
                          style={{
                            backgroundColor: heatColor(
                              count,
                              Math.max(maxSlot, Math.ceil(maxAreaTotal / 8)),
                            ),
                          }}
                        >
                          {count || '·'}
                        </td>
                      ))}
                      <td className="p-2 text-right font-bold">{area.total}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td className="p-2 text-xs font-semibold text-slate-500">Tất cả khu vực</td>
                  {totalBySlot.map((count, index) => (
                    <td key={SLOTS[index]} className="p-2 text-center font-semibold text-slate-600">
                      {count}
                    </td>
                  ))}
                  <td className="p-2 text-right font-bold">{data.totalCompleted}</td>
                </tr>
              </tfoot>
            </table>
            <p className="mt-3 text-xs text-slate-500">
              Màu càng đậm = càng nhiều lịch hoàn tất. Mỗi ô lưới khoảng 1,1 km (2 chữ số thập
              phân), gán về quận/huyện gần nhất.
            </p>
          </div>

          <div className="rounded-2xl border bg-white p-5 shadow-sm">
            <h2 className="mb-3 font-bold">Ô lưới nóng nhất</h2>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {data.cells.slice(0, 9).map((cell) => (
                <div
                  key={`${cell.district}-${cell.gridKey}`}
                  className="flex items-center justify-between rounded-xl border px-3 py-2 text-sm"
                >
                  <span>
                    <strong>{cell.district}</strong>
                    <span className="block text-xs text-slate-500">{cell.gridKey}</span>
                  </span>
                  <span className="rounded-full bg-sky-100 px-2.5 py-1 text-xs font-semibold text-sky-800">
                    {cell.count} lịch
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
