import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CreditCard,
  RefreshCw,
  Sparkles,
  TrendingUp,
  WalletCards,
  X,
} from 'lucide-react';
import type {
  AdminKpiBookingsResponse,
  AdminKpiMetric,
  AdminKpiResponse,
  FinanceSummary,
} from '@homecare/shared';
import { api, ApiError } from '../../lib/api-client';

type Tab = 'ops' | 'finance';

const DAY_MS = 24 * 60 * 60 * 1000;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function vnToday(): string {
  return new Date(Date.now() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(dateKey: string, days: number): string {
  return new Date(Date.parse(`${dateKey}T00:00:00.000Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** Mốc bắt đầu/kết thúc gửi API: ngày chọn là ngày Việt Nam, `to` là đầu ngày kế tiếp (loại trừ). */
function rangeQuery(fromDate: string, toDate: string) {
  return {
    from: new Date(`${fromDate}T00:00:00+07:00`).toISOString(),
    to: new Date(`${addDays(toDate, 1)}T00:00:00+07:00`).toISOString(),
  };
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value);
}

function formatPercent(value: number | null) {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

function formatSeconds(value: number | null) {
  if (value === null) return '—';
  if (value < 60) return `${value} giây`;
  const minutes = Math.floor(value / 60);
  const seconds = value % 60;
  return seconds ? `${minutes} ph ${seconds} gi` : `${minutes} phút`;
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateLabel(dateKey: string) {
  return `${dateKey.slice(8, 10)}/${dateKey.slice(5, 7)}`;
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    PENDING_DISPATCH: 'Chờ điều phối',
    ASSIGNED: 'Đã phân công',
    EN_ROUTE: 'Đang di chuyển',
    ARRIVED: 'Đã đến nơi',
    IN_PROGRESS: 'Đang làm',
    WORK_DONE: 'Chờ thanh toán',
    COMPLETED: 'Hoàn thành',
    CANCELLED: 'Đã hủy',
  };
  return labels[status] ?? status;
}

function errorText(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

function KpiCard({
  icon,
  label,
  value,
  detail,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  detail: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={
        'min-w-0 rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:border-sky-300 hover:bg-sky-50/40 ' +
        (active ? 'border-sky-500 ring-2 ring-sky-200' : 'border-slate-200')
      }
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
        {icon}
      </span>
      <span className="mt-3 block text-xs font-semibold text-slate-500">{label}</span>
      <span className="mt-1 block text-2xl font-bold text-slate-950">{value}</span>
      <span className="mt-1 block text-xs leading-5 text-slate-500">{detail}</span>
    </button>
  );
}

function FinanceCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-bold text-slate-950">{value}</p>
      <p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>
    </div>
  );
}

export function AdminDashboardPage() {
  const today = useMemo(() => vnToday(), []);
  const [fromDate, setFromDate] = useState(() => addDays(today, -6));
  const [toDate, setToDate] = useState(today);
  const [tab, setTab] = useState<Tab>('ops');
  const [selectedMetric, setSelectedMetric] = useState<AdminKpiMetric | null>(null);
  const range = useMemo(() => rangeQuery(fromDate, toDate), [fromDate, toDate]);
  const rangeInvalid = fromDate > toDate;

  const kpi = useQuery({
    queryKey: ['admin', 'kpi', range.from, range.to],
    queryFn: () => api<AdminKpiResponse>('/admin/kpi', { query: range }),
    enabled: !rangeInvalid,
  });
  const finance = useQuery({
    queryKey: ['admin', 'finance', range.from, range.to],
    queryFn: () => api<FinanceSummary>('/payments/finance/summary', { query: range }),
    enabled: tab === 'finance' && !rangeInvalid,
  });
  const drilldown = useQuery({
    queryKey: ['admin', 'kpi-bookings', selectedMetric, range.from, range.to],
    queryFn: () =>
      api<AdminKpiBookingsResponse>('/admin/kpi/bookings', {
        query: { ...range, metric: selectedMetric ?? 'total' },
      }),
    enabled: selectedMetric !== null && !rangeInvalid,
  });

  const totals = kpi.data?.totals;
  const metricCards: Array<{
    metric: AdminKpiMetric;
    label: string;
    value: string | number;
    detail: string;
    icon: React.ReactNode;
  }> = totals
    ? [
        {
          metric: 'total',
          label: 'Số đơn',
          value: totals.totalBookings,
          detail: 'Đơn tạo trong khoảng ngày',
          icon: <Activity size={20} />,
        },
        {
          metric: 'cancelled',
          label: 'Tỷ lệ hủy',
          value: formatPercent(totals.cancelRate),
          detail: `${totals.cancelledBookings}/${totals.totalBookings} đơn bị hủy`,
          icon: <AlertTriangle size={20} />,
        },
        {
          metric: 'accept',
          label: 'Thời gian nhận ca',
          value: formatSeconds(totals.averageAcceptSeconds),
          detail: `${totals.acceptedBookings} đơn đã có KTV nhận`,
          icon: <CalendarClock size={20} />,
        },
        {
          metric: 'on-time',
          label: 'Tỷ lệ đúng giờ',
          value: formatPercent(totals.onTimeRate),
          detail: `${totals.onTimeBookings}/${totals.arrivedBookings} đơn đến đúng giờ`,
          icon: <TrendingUp size={20} />,
        },
        {
          metric: 'complaint',
          label: 'Tỷ lệ khiếu nại',
          value: formatPercent(totals.complaintRate),
          detail: `${totals.disputedBookings}/${totals.totalBookings} đơn có khiếu nại`,
          icon: <AlertTriangle size={20} />,
        },
        {
          metric: 'redo',
          label: 'Tỷ lệ làm lại',
          value: formatPercent(totals.redoRate),
          detail: `${totals.redoBookings}/${totals.totalBookings} đơn làm lại`,
          icon: <RefreshCw size={20} />,
        },
        {
          metric: 'rating',
          label: 'Điểm trung bình',
          value: totals.averageRating === null ? '—' : totals.averageRating.toFixed(2),
          detail: `${totals.ratingCount} đánh giá`,
          icon: <Sparkles size={20} />,
        },
      ]
    : [];

  const daily = kpi.data?.daily ?? [];
  const maxDaily = Math.max(1, ...daily.map((day) => day.totalBookings));
  const selectedLabel =
    metricCards.find((card) => card.metric === selectedMetric)?.label ?? 'Đơn gốc';

  function refresh() {
    void kpi.refetch();
    if (tab === 'finance') void finance.refetch();
    if (selectedMetric) void drilldown.refetch();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Dashboard nghiệp vụ</h1>
          <p className="mt-1 text-sm text-slate-500">
            KPI vận hành và tài chính theo khoảng ngày. Bấm vào một thẻ KPI để xem danh sách đơn
            gốc.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-semibold text-slate-500">
            Từ ngày
            <input
              type="date"
              aria-label="Từ ngày"
              value={fromDate}
              max={toDate}
              onChange={(event) => setFromDate(event.target.value)}
              className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-semibold text-slate-500">
            Đến ngày
            <input
              type="date"
              aria-label="Đến ngày"
              value={toDate}
              min={fromDate}
              onChange={(event) => setToDate(event.target.value)}
              className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900"
            />
          </label>
          <button
            type="button"
            onClick={refresh}
            className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50"
          >
            <RefreshCw size={16} />
            Làm mới
          </button>
        </div>
      </div>

      {rangeInvalid && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700">
          “Đến ngày” phải bằng hoặc sau “Từ ngày”.
        </p>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ops'}
          onClick={() => setTab('ops')}
          className={
            'flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold ' +
            (tab === 'ops'
              ? 'border-sky-600 text-sky-700'
              : 'border-transparent text-slate-500 hover:text-slate-800')
          }
        >
          <Activity size={16} />
          Vận hành
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'finance'}
          onClick={() => setTab('finance')}
          className={
            'flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold ' +
            (tab === 'finance'
              ? 'border-sky-600 text-sky-700'
              : 'border-transparent text-slate-500 hover:text-slate-800')
          }
        >
          <CreditCard size={16} />
          Tài chính
        </button>
      </div>

      {tab === 'ops' ? (
        <>
          {kpi.isError ? (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700"
            >
              {errorText(kpi.error, 'Không tải được KPI. Vui lòng thử lại.')}
            </p>
          ) : kpi.isPending ? (
            <p className="rounded-xl border bg-white p-5 text-slate-500">Đang tải KPI…</p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {metricCards.map((card) => (
                  <KpiCard
                    key={card.metric}
                    icon={card.icon}
                    label={card.label}
                    value={card.value}
                    detail={card.detail}
                    active={selectedMetric === card.metric}
                    onClick={() => setSelectedMetric(card.metric)}
                  />
                ))}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-bold">Biểu đồ theo ngày</h2>
                    <p className="text-sm text-slate-500">
                      Số đơn, đơn hủy và đơn hoàn tất theo ngày Việt Nam.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs font-semibold text-slate-600">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm bg-slate-800" /> Tổng đơn
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm bg-rose-400" /> Hủy
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm bg-sky-500" /> Hoàn tất
                    </span>
                  </div>
                </div>
                {daily.length === 0 ? (
                  <p className="mt-4 text-sm text-slate-500">Không có dữ liệu theo ngày.</p>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <div className="flex h-48 min-w-[520px] items-end gap-3 border-b border-slate-200 px-1">
                      {daily.map((day) => (
                        <div
                          key={day.date}
                          className="flex h-full min-w-[40px] flex-1 flex-col justify-end gap-1"
                          title={`${day.date}: ${day.totalBookings} đơn, ${day.cancelledBookings} hủy, ${day.completedBookings} hoàn tất`}
                        >
                          <div className="flex h-40 items-end justify-center gap-0.5">
                            <div
                              className="w-2.5 rounded-t bg-slate-800"
                              style={{
                                height: `${(day.totalBookings / maxDaily) * 100}%`,
                                minHeight: day.totalBookings > 0 ? 4 : 0,
                              }}
                            />
                            <div
                              className="w-2.5 rounded-t bg-rose-400"
                              style={{
                                height: `${(day.cancelledBookings / maxDaily) * 100}%`,
                                minHeight: day.cancelledBookings > 0 ? 4 : 0,
                              }}
                            />
                            <div
                              className="w-2.5 rounded-t bg-sky-500"
                              style={{
                                height: `${(day.completedBookings / maxDaily) * 100}%`,
                                minHeight: day.completedBookings > 0 ? 4 : 0,
                              }}
                            />
                          </div>
                          <span className="text-center text-[10px] font-semibold text-slate-500">
                            {formatDateLabel(day.date)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {selectedMetric && (
                <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
                    <div>
                      <h2 className="font-bold">Đơn gốc — {selectedLabel}</h2>
                      <p className="text-sm text-slate-500">
                        {drilldown.data
                          ? `${drilldown.data.total} đơn trong khoảng đã chọn`
                          : 'Đang tải danh sách đơn…'}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Đóng danh sách đơn"
                      onClick={() => setSelectedMetric(null)}
                      className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-50"
                    >
                      <X size={16} />
                    </button>
                  </div>
                  {drilldown.isError ? (
                    <p
                      role="alert"
                      className="m-5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"
                    >
                      {errorText(drilldown.error, 'Không tải được danh sách đơn gốc.')}
                    </p>
                  ) : drilldown.isPending ? (
                    <p className="p-5 text-sm text-slate-500">Đang tải danh sách đơn…</p>
                  ) : !drilldown.data || drilldown.data.items.length === 0 ? (
                    <p className="p-5 text-sm text-slate-500">Không có đơn nào trong khoảng này.</p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {drilldown.data.items.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-sky-700">{item.code}</p>
                            <p className="font-semibold text-slate-950">{item.serviceTitle}</p>
                            <p className="text-slate-500">
                              {item.customerName} · Hẹn {formatDateTime(item.scheduledStart)}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {item.note && (
                              <span className="rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800">
                                {item.note}
                              </span>
                            )}
                            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
                              {statusLabel(item.status)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      ) : finance.isError ? (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700">
          {errorText(finance.error, 'Không tải được số liệu tài chính. Vui lòng thử lại.')}
        </p>
      ) : finance.isPending ? (
        <p className="rounded-xl border bg-white p-5 text-slate-500">Đang tải số liệu tài chính…</p>
      ) : finance.data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <FinanceCard
              label="Doanh thu đã thu"
              value={formatCurrency(finance.data.collected.total)}
              detail={`${finance.data.collected.count} giao dịch · Cổng ${formatCurrency(finance.data.collected.gateway)} · Tiền mặt ${formatCurrency(finance.data.collected.cash)}`}
            />
            <FinanceCard
              label="Đã hoàn tiền"
              value={formatCurrency(finance.data.refunded.total)}
              detail={`${finance.data.refunded.count} lượt hoàn tiền`}
            />
            <FinanceCard
              label="Phần kỹ thuật viên"
              value={formatCurrency(finance.data.technicianShare)}
              detail="Theo sổ cái kỹ thuật viên trong khoảng"
            />
            <FinanceCard
              label="Hoa hồng sàn"
              value={formatCurrency(finance.data.platformCommission)}
              detail="Doanh thu thu được trừ hoàn tiền và phần KTV"
            />
            <FinanceCard
              label="Chờ chi trả kỹ thuật viên"
              value={formatCurrency(finance.data.payoutsPending.total)}
              detail={`${finance.data.payoutsPending.technicians} kỹ thuật viên đủ điều kiện`}
            />
            <FinanceCard
              label="Công nợ kỹ thuật viên"
              value={formatCurrency(finance.data.technicianDebt.total)}
              detail={`${finance.data.technicianDebt.technicians} kỹ thuật viên có số dư âm`}
            />
            <FinanceCard
              label="Công nợ khách hàng"
              value={formatCurrency(finance.data.customerDebt.total)}
              detail={`${finance.data.customerDebt.count} khoản đang mở`}
            />
            <FinanceCard
              label="Callback IPN lỗi"
              value={String(finance.data.invalidCallbacks)}
              detail="Callback sai chữ ký trong khoảng"
            />
          </div>
          <p className="flex items-center gap-2 text-xs text-slate-500">
            <WalletCards size={14} />
            Cập nhật lúc {formatDateTime(finance.data.generatedAt)}
          </p>
        </>
      ) : null}
    </div>
  );
}
