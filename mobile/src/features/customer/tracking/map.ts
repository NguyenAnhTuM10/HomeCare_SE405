export type Point = { lat: number; lng: number };
export const height = 260;
const tileSize = 256;
const maxLatitude = 85.0511287798066;
const tileHeaders = {
  'User-Agent': 'HomeCare-SE405/1.0 (https://github.com/NguyenAnhTuM10/HomeCare_SE405)',
};
export const mapTileSource = (uri: string) => ({ uri, headers: tileHeaders });

// Giới hạn vĩ độ để phép chiếu Web Mercator không tiến ra vô cực ở hai cực.
function project(point: Point) {
  const latitude = Math.max(-maxLatitude, Math.min(maxLatitude, point.lat));
  return {
    x: (point.lng + 180) / 360,
    y: (1 - Math.asinh(Math.tan((latitude * Math.PI) / 180)) / Math.PI) / 2,
  };
}

export function pointToPixel(point: Point, zoom: number) {
  const { x, y } = project(point);
  const scale = tileSize * 2 ** zoom;
  return { x: x * scale, y: y * scale };
}

export function pixelToPoint(point: { x: number; y: number }, zoom: number): Point {
  const scale = tileSize * 2 ** zoom;
  // Quấn kinh độ qua đường đổi ngày và giữ tâm trong hàng ô hợp lệ ở hai cực.
  const x = ((point.x % scale) + scale) % scale;
  const y = Math.max(0, Math.min(scale, point.y));
  return {
    lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / scale))) * 180) / Math.PI,
    lng: (x / scale) * 360 - 180,
  };
}

export function shiftMapCenter(center: Point, zoom: number, dx: number, dy: number) {
  const { x, y } = pointToPixel(center, zoom);
  return pixelToPoint({ x: x - dx, y: y - dy }, zoom);
}

export function tilesAtCenter(center: Point, zoom: number, width: number, mapHeight: number) {
  const { x, y } = pointToPixel(center, zoom);
  return visibleTiles(zoom, x - width / 2, y - mapHeight / 2, width, mapHeight);
}

export function viewport(width: number, destination: Point, location: Point | null) {
  const home = project(destination);
  const tech = location ? project(location) : home;
  const dx = tech.x - home.x - Math.round(tech.x - home.x);
  const dy = tech.y - home.y;
  let zoom = 16;
  while (
    zoom > 0 &&
    (Math.abs(dx) * tileSize * 2 ** zoom > width - 76 ||
      Math.abs(dy) * tileSize * 2 ** zoom > height - 92)
  )
    zoom--;
  const scale = 2 ** zoom * tileSize;
  const left = (home.x + dx / 2) * scale - width / 2;
  const top = (home.y + dy / 2) * scale - height / 2;
  return {
    tiles: visibleTiles(zoom, left, top, width, height),
    home: { left: width / 2 - (dx * scale) / 2, top: height / 2 - (dy * scale) / 2 },
    tech: { left: width / 2 + (dx * scale) / 2, top: height / 2 + (dy * scale) / 2 },
  };
}

// Chỉ tạo ô giao với khung nhìn để hai màn hình dùng chung nguồn ảnh mà không tải dư.
function visibleTiles(zoom: number, left: number, top: number, width: number, mapHeight: number) {
  const count = 2 ** zoom;
  const tiles = [];
  for (let x = Math.floor(left / tileSize); x * tileSize < left + width; x++) {
    for (
      let y = Math.max(0, Math.floor(top / tileSize));
      y * tileSize < top + mapHeight && y < count;
      y++
    ) {
      const wrappedX = ((x % count) + count) % count;
      tiles.push({
        left: x * tileSize - left,
        top: y * tileSize - top,
        uri: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${y}.png`,
      });
    }
  }
  return tiles;
}
