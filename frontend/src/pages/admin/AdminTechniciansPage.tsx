import type { AdminTechnicianView, ServiceDomain } from '@homecare/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Search, UserPlus, X } from 'lucide-react';
import { useState } from 'react';
import { ApiError, api } from '../../lib/api-client';

interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

const SKILLS: { value: ServiceDomain; label: string }[] = [
  { value: 'CLEANING', label: 'Dọn dẹp' },
  { value: 'REPAIR', label: 'Sửa chữa' },
  { value: 'APPLIANCE', label: 'Thiết bị gia dụng' },
  { value: 'INSPECTION', label: 'Kiểm định' },
];

const AREA_SUGGESTIONS = [
  'Quận 1',
  'Quận 3',
  'Quận 4',
  'Quận 5',
  'Quận 6',
  'Quận 7',
  'Quận 8',
  'Quận 10',
  'Quận 11',
  'Quận 12',
  'Bình Thạnh',
  'Phú Nhuận',
  'Tân Bình',
  'Tân Phú',
  'Gò Vấp',
  'Bình Tân',
  'TP Thủ Đức',
  'Nhà Bè',
  'Hóc Môn',
  'Bình Chánh',
  'Củ Chi',
  'Cần Giờ',
];

const PAGE_SIZE = 10;

/** HC-42 · Admin tạo tài khoản KTV (mã TECH, kỹ năng, khu vực) và xem hai trạng thái riêng. */
export function AdminTechniciansPage() {
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | 'ACTIVE' | 'LOCKED'>('');
  const [suspended, setSuspended] = useState<'' | 'true' | 'false'>('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);

  const technicians = useQuery({
    queryKey: ['admin', 'technicians', { q, status, suspended, page }],
    queryFn: () =>
      api<Page<AdminTechnicianView>>('/admin/technicians', {
        query: {
          q: q || undefined,
          status: status || undefined,
          dispatchSuspended: suspended || undefined,
          page,
          pageSize: PAGE_SIZE,
        },
      }),
    placeholderData: keepPreviousData,
  });

  const totalPages = technicians.data
    ? Math.max(1, Math.ceil(technicians.data.total / technicians.data.pageSize))
    : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold">Kỹ thuật viên</h1>
        <div className="flex flex-wrap gap-2">
          <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3">
            <Search size={16} className="text-slate-400" />
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Tên, email, mã TECH"
              className="h-10 w-48 text-sm outline-none"
            />
          </label>
          <select
            aria-label="Lọc theo trạng thái đăng nhập"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as '' | 'ACTIVE' | 'LOCKED');
              setPage(1);
            }}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
          >
            <option value="">Mọi trạng thái đăng nhập</option>
            <option value="ACTIVE">Hoạt động</option>
            <option value="LOCKED">Đã khóa</option>
          </select>
          <select
            aria-label="Lọc theo tạm ngưng nhận việc"
            value={suspended}
            onChange={(e) => {
              setSuspended(e.target.value as '' | 'true' | 'false');
              setPage(1);
            }}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
          >
            <option value="">Mọi trạng thái nhận việc</option>
            <option value="false">Đang nhận việc</option>
            <option value="true">Tạm ngưng nhận việc</option>
          </select>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-950 px-4 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <Plus size={16} /> Tạo kỹ thuật viên
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Kỹ thuật viên</th>
              <th className="px-4 py-3">Liên hệ</th>
              <th className="px-4 py-3">Kỹ năng</th>
              <th className="px-4 py-3">Khu vực</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-4 py-3">Lần đăng nhập cuối</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {technicians.isLoading && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  <Loader2 className="mx-auto animate-spin" />
                </td>
              </tr>
            )}
            {technicians.data?.items.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  Chưa có kỹ thuật viên phù hợp.
                </td>
              </tr>
            )}
            {technicians.data?.items.map((t) => (
              <tr key={t.id}>
                <td className="px-4 py-3">
                  <div className="font-semibold">{t.fullName}</div>
                  <div className="text-xs font-mono text-slate-500">{t.technicianCode}</div>
                </td>
                <td className="px-4 py-3 text-slate-600">
                  {t.email ?? '—'}
                  {t.phone ? <div>{t.phone}</div> : null}
                </td>
                <td className="px-4 py-3">
                  {t.skills
                    .map((skill) => SKILLS.find((s) => s.value === skill)?.label ?? skill)
                    .join(', ')}
                </td>
                <td className="px-4 py-3 text-slate-600">
                  {t.serviceAreas.length > 0 ? t.serviceAreas.join(', ') : '—'}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                      t.status === 'ACTIVE'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {t.status === 'ACTIVE' ? 'Hoạt động' : 'Đã khóa'}
                  </span>
                  {t.loginLocked && (
                    <span className="ml-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-700">
                      Khóa tạm
                    </span>
                  )}
                  {t.dispatchSuspended && (
                    <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                      Tạm ngưng nhận việc
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-slate-500">
                  {t.lastLoginAt ? new Date(t.lastLoginAt).toLocaleString('vi-VN') : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm text-slate-600">
        <span>Tổng: {technicians.data?.total ?? 0}</span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 disabled:opacity-40"
          >
            Trước
          </button>
          <span className="px-2 py-1.5">
            {page}/{totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage(page + 1)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 disabled:opacity-40"
          >
            Sau
          </button>
        </div>
      </div>

      {creating && (
        <CreateTechnicianDialog
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            void queryClient.invalidateQueries({ queryKey: ['admin', 'technicians'] });
          }}
        />
      )}
    </div>
  );
}

function parseAreas(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function CreateTechnicianDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [skills, setSkills] = useState<ServiceDomain[]>([]);
  const [areas, setAreas] = useState('');
  const [experienceYears, setExperienceYears] = useState('0');

  const create = useMutation({
    mutationFn: () =>
      api<AdminTechnicianView>('/admin/technicians', {
        method: 'POST',
        body: {
          fullName: fullName.trim(),
          ...(email.trim() ? { email: email.trim() } : {}),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          password,
          skills,
          serviceAreas: parseAreas(areas),
          experienceYears: Number(experienceYears) || 0,
        },
      }),
    onSuccess: onCreated,
  });

  const toggleSkill = (skill: ServiceDomain) =>
    setSkills((current) =>
      current.includes(skill) ? current.filter((item) => item !== skill) : [...current, skill],
    );

  const errorText =
    create.error instanceof ApiError
      ? (create.error.details?.[0]?.message ?? create.error.message)
      : create.error
        ? 'Có lỗi xảy ra, vui lòng thử lại.'
        : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <UserPlus size={18} /> Tạo tài khoản kỹ thuật viên
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Mã TECH được tạo tự động. Email và số điện thoại không được trùng với tài khoản khách
              hoặc tài khoản khác.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="rounded p-1 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold sm:col-span-2">
            Họ tên
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
            />
          </label>
          <label className="block text-sm font-semibold">
            Email (tuỳ chọn)
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
            />
          </label>
          <label className="block text-sm font-semibold">
            Số điện thoại (tuỳ chọn)
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="09xxxxxxxx"
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
            />
          </label>
          <label className="block text-sm font-semibold">
            Mật khẩu ban đầu
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
            />
            <span className="mt-1 block text-xs font-normal text-slate-500">
              Tối thiểu 8 ký tự, có chữ và số.
            </span>
          </label>
          <label className="block text-sm font-semibold">
            Kinh nghiệm (năm)
            <input
              type="number"
              min={0}
              max={60}
              value={experienceYears}
              onChange={(e) => setExperienceYears(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
            />
          </label>
          <div className="text-sm font-semibold sm:col-span-2">
            Kỹ năng
            <div className="mt-1 flex flex-wrap gap-2">
              {SKILLS.map(({ value, label }) => {
                const active = skills.includes(value);
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleSkill(value)}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                      active
                        ? 'border-cyan-600 bg-cyan-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="block text-sm font-semibold sm:col-span-2">
            Khu vực phục vụ (cách nhau bằng dấu phẩy)
            <input
              value={areas}
              onChange={(e) => setAreas(e.target.value)}
              list="hc-service-areas"
              placeholder="Quận 7, Nhà Bè"
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
            />
            <datalist id="hc-service-areas">
              {AREA_SUGGESTIONS.map((area) => (
                <option key={area} value={area} />
              ))}
            </datalist>
          </label>
        </div>

        {errorText && (
          <p role="alert" className="mt-3 text-sm font-semibold text-rose-600">
            {errorText}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={create.isPending}
            onClick={() => create.mutate()}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {create.isPending && <Loader2 size={14} className="animate-spin" />}
            Tạo tài khoản
          </button>
        </div>
      </div>
    </div>
  );
}
