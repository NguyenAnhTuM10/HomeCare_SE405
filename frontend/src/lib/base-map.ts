/**
 * Nền bản đồ dùng chung cho trang admin (Vị trí thợ, Bản đồ nhiệt): Leaflet với ảnh của OpenStreetMap, miễn phí và
 * không cần API key, chỉ bắt buộc ghi nguồn. Trước đây dùng CARTO, từ 12/2026 bên đó in "API KEY REQUIRED" lên ảnh.
 * Máy chủ ảnh này dành cho lưu lượng nhỏ; khi có nhiều người dùng thật thì đổi sang dịch vụ trả phí ở đúng một chỗ này.
 */
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const HO_CHI_MINH: L.LatLngTuple = [10.77, 106.7];

/** Dựng bản đồ vào `host`; trả về bản đồ và hàm dọn khi rời trang. */
export function mountBaseMap(host: HTMLElement): { view: L.Map; dispose: () => void } {
  const view = L.map(host).setView(HO_CHI_MINH, 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    // OpenStreetMap từ chối yêu cầu không cho biết trang gọi.
    referrerPolicy: 'strict-origin-when-cross-origin',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">Người đóng góp OpenStreetMap</a>',
  }).addTo(view);
  const observer = new ResizeObserver(() => view.invalidateSize());
  observer.observe(host);
  return {
    view,
    dispose: () => {
      observer.disconnect();
      view.remove();
    },
  };
}
