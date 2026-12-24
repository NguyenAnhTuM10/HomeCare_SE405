/**
 * Bản đồ nhiệt nhu cầu (HC-79): mỗi ô lưới khoảng 1,1 km là một vòng tròn, càng nhiều lịch hoàn tất càng to và đậm.
 * Chỉ dùng tâm ô và số lịch do server gom, không có địa chỉ hay tọa độ của khách.
 */
import type { DemandHeatmapCell } from '@homecare/shared';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { mountBaseMap } from '../../lib/base-map';

export function DemandMap({ cells, max }: { cells: DemandHeatmapCell[]; max: number }) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!host.current) return;
    const { view, dispose } = mountBaseMap(host.current);
    map.current = view;
    return () => {
      dispose();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const view = map.current;
    if (!view || !cells.length) return;
    const layer = L.layerGroup().addTo(view);
    for (const { lat, lng, district, count } of cells) {
      const heat = count / Math.max(1, max);
      const label = document.createElement('span');
      label.textContent = `${district} · ${count} lịch`;
      // Căn bậc hai để diện tích vòng tròn tỷ lệ với số lịch, ô ít lịch vẫn thấy được.
      L.circleMarker([lat, lng], {
        radius: 6 + 14 * Math.sqrt(heat),
        stroke: false,
        fillColor: heat > 0.66 ? '#e11d48' : heat > 0.33 ? '#f59e0b' : '#0284c7',
        fillOpacity: 0.35 + 0.3 * heat,
      })
        .bindTooltip(label, { direction: 'top' })
        .addTo(layer);
    }
    view.fitBounds(
      cells.map(({ lat, lng }): L.LatLngTuple => [lat, lng]),
      { maxZoom: 14, padding: [60, 60] },
    );
    return () => {
      view.removeLayer(layer);
    };
  }, [cells, max]);

  return (
    <div
      ref={host}
      aria-label="Bản đồ nhiệt nhu cầu theo khu vực"
      className="isolate h-[48vh] rounded-xl lg:h-[56vh]"
    />
  );
}
