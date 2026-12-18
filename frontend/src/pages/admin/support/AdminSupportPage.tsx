/**
 * HC-78: điều hướng giữa hàng đợi /support/tickets và /admin/disputes.
 * Lưu tab trên URL để giữ ngữ cảnh khi tải lại hoặc quay lại trang.
 */
import { useSearchParams } from 'react-router';
import { Tickets } from './Tickets';
import { Disputes } from './Disputes';

export function AdminSupportPage() {
  const [params, setParams] = useSearchParams();
  const active = params.get('tab') === 'disputes' ? 'disputes' : 'tickets';
  return (
    <div className="space-y-4 text-slate-900">
      <h1 className="text-2xl font-bold">Hỗ trợ</h1>
      <nav aria-label="Mục hỗ trợ" className="flex gap-6 border-b text-sm font-semibold">
        {Object.entries({ tickets: 'Ticket', disputes: 'Khiếu nại' }).map(([tab, label]) => (
          <button
            key={tab}
            aria-current={active === tab ? 'page' : undefined}
            onClick={() => setParams({ tab })}
            className={`border-b-2 pb-3 ${active === tab ? 'border-sky-600 text-sky-700' : 'border-transparent text-slate-500 hover:text-slate-900'}`}
          >
            {label}
          </button>
        ))}
      </nav>
      {active === 'tickets' ? <Tickets /> : <Disputes />}
    </div>
  );
}
