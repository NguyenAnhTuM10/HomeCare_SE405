/** Quản trị Chợ: đơn hàng (đối chiếu tiền, xử trả hàng, tua nhanh khi demo) và gian hàng (duyệt, treo). */
import { useState } from 'react';
import { OrdersTab } from './OrdersTab';
import { ShopsTab } from './ShopsTab';

const tabs = [
  { key: 'orders', label: 'Đơn hàng' },
  { key: 'shops', label: 'Gian hàng' },
] as const;

export function AdminMarketPage() {
  const [tab, setTab] = useState<(typeof tabs)[number]['key']>('orders');
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Quản trị Chợ" className="flex gap-2">
        {tabs.map(({ key, label }) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${tab === key ? 'bg-slate-950 text-white' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'orders' ? <OrdersTab /> : <ShopsTab />}
    </div>
  );
}
