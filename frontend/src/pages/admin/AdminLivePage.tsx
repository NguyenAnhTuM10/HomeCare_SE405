import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { liveTechniciansSchema, type LiveTechnician } from '@homecare/shared';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../../lib/api-client';

const labels = { EN_ROUTE: 'Đang đến', IN_PROGRESS: 'Đang làm' };
const colors = { EN_ROUTE: '#0369a1', IN_PROGRESS: '#047857' };
function positions(rows: LiveTechnician[]): L.LatLngTuple[] {
  return rows.map((r) => [r.lat, r.lng]);
}
export function AdminLivePage() {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [selected, select] = useState('');
  const query = useQuery({
    queryKey: ['admin', 'live'],
    queryFn: async () => liveTechniciansSchema.parse(await api<unknown>('/admin/live')),
    refetchInterval: 5000,
    retry: false,
    gcTime: 0,
  });
  const [now, tick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const unavailable = query.isError || query.isPaused;
  const rows = useMemo(() => {
    if (unavailable || !query.data) return undefined;
    const fresh = query.data.filter((r) => Date.parse(r.recordedAt) >= now - 120000);
    return fresh.length === query.data.length ? query.data : fresh;
  }, [unavailable, query.data, now]);
  const fitted = useRef(false);
  useEffect(() => {
    if (!host.current) return;
    const view = L.map(host.current).setView([10.77, 106.7], 12);
    map.current = view;
    L.tileLayer('https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }).addTo(view);
    const observer = new ResizeObserver(() => view.invalidateSize());
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      view.remove();
      map.current = null;
      fitted.current = false;
    };
  }, []);
  useEffect(() => {
    const view = map.current;
    if (!view) return;
    if (!rows?.length) {
      fitted.current = false;
      return;
    }
    const layer = L.layerGroup().addTo(view);
    if (!fitted.current) {
      view.fitBounds(positions(rows), { maxZoom: 15, padding: [50, 50] });
      fitted.current = true;
    }
    for (const r of rows) {
      const label = document.createElement('span');
      label.textContent = r.name + ' · ' + r.code;
      L.circleMarker([r.lat, r.lng], {
        radius: selected === r.code ? 12 : 8,
        color: 'white',
        weight: 3,
        fillColor: colors[r.status],
        fillOpacity: 1,
      })
        .bindTooltip(label, { permanent: selected === r.code, direction: 'top' })
        .on('click', () => select(r.code))
        .addTo(layer);
    }
    return () => {
      view.removeLayer(layer);
    };
  }, [rows, selected]);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Vị trí thợ</h1>
          <p className="text-sm text-slate-600" aria-live="polite">
            {unavailable
              ? 'Mất kết nối · Không thể tải vị trí'
              : query.isPending
                ? 'Đang tải vị trí…'
                : (rows?.length ?? 0) + ' đơn có GPS · Cập nhật mỗi 5 giây'}
          </p>
        </div>
        <button
          className="rounded-lg border bg-white px-4 py-2 text-sm font-semibold"
          onClick={() => void query.refetch()}
        >
          Làm mới
        </button>
      </div>
      <div className="grid overflow-hidden rounded-xl border bg-white lg:grid-cols-[1fr_320px]">
        <div ref={host} aria-label="Bản đồ vị trí thợ" className="isolate h-[48vh] lg:h-[65vh]" />
        <aside className="max-h-[65vh] overflow-auto">
          <button
            className="w-full border-b p-4 text-left text-sm font-semibold"
            disabled={!rows?.length}
            onClick={() => {
              select('');
              if (rows?.length)
                map.current?.fitBounds(positions(rows), { maxZoom: 15, padding: [50, 50] });
            }}
          >
            Xem tất cả trên bản đồ
          </button>
          {rows?.length === 0 && (
            <p className="p-4 text-sm text-slate-500">
              Chưa có vị trí GPS hợp lệ trong 2 phút qua.
            </p>
          )}
          {rows?.map((r) => (
            <button
              key={r.code}
              aria-pressed={selected === r.code}
              className="block w-full border-b p-4 text-left hover:bg-slate-50 aria-pressed:bg-sky-50"
              onClick={() => {
                select(r.code);
                map.current?.setView([r.lat, r.lng], 16);
              }}
            >
              <strong>{r.name}</strong>
              <span className="block text-sm text-slate-600">
                {r.code} · {new Date(r.recordedAt).toLocaleTimeString('vi-VN')}
              </span>
              <span className="text-sm font-semibold" style={{ color: colors[r.status] }}>
                ● {labels[r.status]}
              </span>
            </button>
          ))}
        </aside>
      </div>
    </div>
  );
}
