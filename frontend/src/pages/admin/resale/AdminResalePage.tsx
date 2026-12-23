/**
 * Trang quản trị đồ cũ (docs/specs/resale.md mục 11): tin đăng, báo cáo cần xử lý, tỷ lệ theo KTV.
 * Lưu tab trên URL để tải lại hoặc quay lại vẫn đúng chỗ, giống trang Hỗ trợ.
 */
import { useSearchParams } from 'react-router';
import { Listings } from './Listings';
import { Reports } from './Reports';
import { TechnicianStats } from './TechnicianStats';

const tabs = {
  reports: { label: 'Báo cáo', view: Reports },
  listings: { label: 'Tin đăng', view: Listings },
  technicians: { label: 'Kỹ thuật viên', view: TechnicianStats },
};

export function AdminResalePage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? '';
  const active = Object.hasOwn(tabs, tab) ? (tab as keyof typeof tabs) : 'reports';
  const View = tabs[active].view;
  return (
    <div className="space-y-4 text-slate-900">
      <h1 className="text-2xl font-bold">Đồ cũ</h1>
      <nav aria-label="Mục đồ cũ" className="flex gap-6 border-b text-sm font-semibold">
        {Object.entries(tabs).map(([key, { label }]) => (
          <button
            key={key}
            aria-current={active === key ? 'page' : undefined}
            onClick={() => setParams({ tab: key })}
            className={`border-b-2 pb-3 ${active === key ? 'border-sky-600 text-sky-700' : 'border-transparent text-slate-500 hover:text-slate-900'}`}
          >
            {label}
          </button>
        ))}
      </nav>
      <View />
    </div>
  );
}
