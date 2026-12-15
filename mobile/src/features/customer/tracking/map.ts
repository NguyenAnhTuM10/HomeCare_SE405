type Point = { lat: number; lng: number };
export const height = 260;
const tileSize = 256;

// Web Mercator coordinates in a unit square, scaled to the visible tile grid below.
function project(point: Point) {
  const latitude = Math.max(-85.05112878, Math.min(85.05112878, point.lat));
  return {
    x: (point.lng + 180) / 360,
    y: (1 - Math.asinh(Math.tan((latitude * Math.PI) / 180)) / Math.PI) / 2,
  };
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
  const count = 2 ** zoom;
  const scale = count * tileSize;
  const left = (home.x + dx / 2) * scale - width / 2;
  const top = (home.y + dy / 2) * scale - height / 2;
  const tiles = [];
  for (let x = Math.floor(left / tileSize); x * tileSize < left + width; x++) {
    for (
      let y = Math.max(0, Math.floor(top / tileSize));
      y * tileSize < top + height && y < count;
      y++
    ) {
      tiles.push({
        left: x * tileSize - left,
        top: y * tileSize - top,
        uri:
          'https://tile.openstreetmap.org/' +
          zoom +
          '/' +
          (((x % count) + count) % count) +
          '/' +
          y +
          '.png',
      });
    }
  }
  return {
    tiles,
    home: { left: width / 2 - (dx * scale) / 2, top: height / 2 - (dy * scale) / 2 },
    tech: { left: width / 2 + (dx * scale) / 2, top: height / 2 + (dy * scale) / 2 },
  };
}
