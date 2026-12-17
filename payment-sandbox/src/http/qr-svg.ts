/** Lớp hiển thị HC-80 chuyển chuỗi VietQR đã kiểm CRC thành SVG trên trang sandbox.
 * Trang checkout gọi bộ mã hóa toqr đã có trong workspace để tránh tự cài mã sửa lỗi QR. */
import { toQR } from 'toqr';

const QUIET_ZONE_MODULES = 4;

// Ma trận QR cần khoảng trắng bốn module mỗi bên để máy quét nhận ra các góc định vị.
export function renderQrSvg(payload: string): string {
  const modules = toQR(payload);
  const size = Math.sqrt(modules.length);
  const extent = size + QUIET_ZONE_MODULES * 2;
  const path: string[] = [];
  modules.forEach((dark, index) => {
    if (dark) {
      const x = (index % size) + QUIET_ZONE_MODULES;
      const y = Math.floor(index / size) + QUIET_ZONE_MODULES;
      path.push(`M${x} ${y}h1v1h-1z`);
    }
  });
  return `<svg class="qr" role="img" aria-label="Mã VietQR giao dịch thử" xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 ${extent} ${extent}" shape-rendering="crispEdges">
    <rect width="${extent}" height="${extent}" fill="#fff"/><path d="${path.join('')}" fill="#111"/>
  </svg>`;
}
