/**
 * Tab Kỹ thuật viên: số phiếu, tỷ lệ không đạt, tỷ lệ sửa xong là đạt (docs/specs/resale.md mục 7).
 * Để admin thấy KTV nào chấm lệch hẳn so với người khác. `GET /admin/resale/technician-stats`.
 */
import type { ResaleTechnicianStat } from '@homecare/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api-client';
import { Failure } from '../support/ui';
import { rate } from './resale';

const path = '/admin/resale/technician-stats';
const columns = ['Kỹ thuật viên', 'Số phiếu', 'Tỷ lệ không đạt', 'Sửa xong là đạt'];

export function TechnicianStats() {
  const stats = useQuery({ queryKey: [path], queryFn: () => api<ResaleTechnicianStat[]>(path) });
  if (!stats.data)
    return stats.isPending ? (
      <p>Đang tải số liệu…</p>
    ) : (
      <Failure error={stats.error} retry={() => stats.refetch()} />
    );
  return (
    <div className="space-y-3 text-sm">
      <Failure error={stats.error} retry={() => stats.refetch()} />
      {stats.data.length === 0 ? (
        <p className="rounded-2xl border bg-white p-5 text-slate-500">
          Chưa có kỹ thuật viên nào nộp phiếu.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-white">
          <table className="w-full text-left">
            <thead className="border-b text-slate-500">
              <tr>
                {columns.map((title) => (
                  <th key={title} scope="col" className="p-3 font-semibold">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {stats.data.map((row) => (
                <tr key={row.technicianId}>
                  <th scope="row" className="p-3 font-semibold [overflow-wrap:anywhere]">
                    {row.name}
                  </th>
                  <td className="p-3">{row.reports}</td>
                  <td className="p-3">
                    {rate(row.failed, row.reports)} ({row.failed}/{row.reports})
                  </td>
                  <td className="p-3">
                    {rate(row.repairedPassed, row.repaired)} ({row.repairedPassed}/{row.repaired})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
