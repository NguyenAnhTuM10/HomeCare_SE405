/**
 * Kiểm thử toán Web Mercator dùng chung cho ghim địa chỉ (HC-32) và theo dõi.
 * Jest chạy các ca đổi hệ tọa độ, kéo bản đồ và giới hạn ô ảnh.
 */
import { height, pixelToPoint, pointToPixel, shiftMapCenter, tilesAtCenter, viewport } from './map';

describe('Web Mercator', () => {
  it.each([
    { lat: 10.7769, lng: 106.7009 },
    { lat: -84.9, lng: -179.9999 },
    { lat: 84.9, lng: 179.9999 },
  ])('khôi phục tọa độ với sai số dưới một phần triệu độ ($lat, $lng)', (point) => {
    const result = pixelToPoint(pointToPixel(point, 17), 17);
    expect(Math.abs(result.lat - point.lat)).toBeLessThan(1e-6);
    expect(Math.abs(result.lng - point.lng)).toBeLessThan(1e-6);
  });

  it('kéo sang phải 100 pixel ở zoom 17 dịch tâm về phía tây khoảng 119,43 m tại xích đạo', () => {
    const result = shiftMapCenter({ lat: 0, lng: 0 }, 17, 100, 0);
    expect(result.lng).toBeCloseTo(-0.00107288360595703125, 10);
    expect(result.lat).toBe(0);
    expect((-result.lng * 40075016.69) / 360).toBeCloseTo(119.43, 2);
  });

  it('quấn qua mép ±180° và giới hạn cả hai cực', () => {
    expect(shiftMapCenter({ lat: 0, lng: 180 }, 17, 0, 0).lng).toBe(-180);
    expect(shiftMapCenter({ lat: 0, lng: -180 }, 17, 1, 0).lng).toBeGreaterThan(179.99);
    expect(shiftMapCenter({ lat: 0, lng: 180 }, 17, -1, 0).lng).toBeLessThan(-179.99);
    expect(shiftMapCenter({ lat: 90, lng: 0 }, 17, 0, 100).lat).toBeCloseTo(85.05112878, 8);
    expect(shiftMapCenter({ lat: -90, lng: 0 }, 17, 0, -100).lat).toBeCloseTo(-85.05112878, 8);
  });

  it('chỉ chọn các ô giao với khung và dùng đúng cột ở đường đổi ngày', () => {
    const tiles = tilesAtCenter({ lat: 0, lng: -180 }, 12, 256, 256);
    expect(tiles.map(({ uri }) => uri.split('/12/')[1])).toEqual([
      '4095/2047.png',
      '4095/2048.png',
      '0/2047.png',
      '0/2048.png',
    ]);
  });
});

const home = { lat: 10.78, lng: 106.7 };
it('centres the destination while GPS is pending', () => {
  expect(viewport(360, home, null).home).toEqual({ left: 180, top: height / 2 });
});
it('keeps both markers visible and places the technician north-east', () => {
  const view = viewport(320, home, { lat: 10.89, lng: 106.82 });
  expect(view.tech.left).toBeGreaterThan(view.home.left);
  expect(view.tech.top).toBeLessThan(view.home.top);
  expect(view.tech.left).toBeLessThan(290);
  expect(view.tech.top).toBeGreaterThan(30);
  expect(view.tiles.length).toBeGreaterThan(0);
});
