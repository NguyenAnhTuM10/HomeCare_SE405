/**
 * Khu Kỹ thuật viên của admin: danh sách tài khoản (HC-42) và đơn đăng ký làm KTV.
 * Lưu tab trên URL để tải lại hoặc quay lại vẫn đúng chỗ, giống trang Đồ cũ.
 */
import { useSearchParams } from 'react-router';
import { AdminTechniciansPage } from '../AdminTechniciansPage';
import { ApplicationsTab } from './ApplicationsTab';

const tabs = {
  accounts: { label: 'Tài khoản', view: AdminTechniciansPage },
  applications: { label: 'Đơn đăng ký', view: ApplicationsTab },
};

export function TechniciansArea() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? '';
  const active = Object.hasOwn(tabs, tab) ? (tab as keyof typeof tabs) : 'accounts';
  const View = tabs[active].view;
  return (
    <div className="space-y-4 text-slate-900">
      <nav aria-label="Mục kỹ thuật viên" className="flex gap-6 border-b text-sm font-semibold">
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
