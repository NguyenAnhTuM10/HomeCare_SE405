/**
 * Tâm các quận/huyện TP.HCM dùng để quy đổi toạ độ thành khu vực gần nhất.
 * Đây là dữ liệu tham chiếu cố định, không phải dữ liệu cá nhân của khách.
 */
export interface DistrictCenter {
  name: string;
  lat: number;
  lng: number;
}

export const HCMC_DISTRICTS: DistrictCenter[] = [
  { name: 'Quận 1', lat: 10.7769, lng: 106.7009 },
  { name: 'Quận 3', lat: 10.784, lng: 106.684 },
  { name: 'Quận 4', lat: 10.757, lng: 106.705 },
  { name: 'Quận 5', lat: 10.754, lng: 106.663 },
  { name: 'Quận 6', lat: 10.746, lng: 106.635 },
  { name: 'Quận 7', lat: 10.734, lng: 106.721 },
  { name: 'Quận 8', lat: 10.74, lng: 106.66 },
  { name: 'Quận 10', lat: 10.772, lng: 106.668 },
  { name: 'Quận 11', lat: 10.763, lng: 106.65 },
  { name: 'Quận 12', lat: 10.867, lng: 106.641 },
  { name: 'Bình Thạnh', lat: 10.81, lng: 106.709 },
  { name: 'Phú Nhuận', lat: 10.799, lng: 106.68 },
  { name: 'Tân Bình', lat: 10.801, lng: 106.652 },
  { name: 'Tân Phú', lat: 10.79, lng: 106.628 },
  { name: 'Gò Vấp', lat: 10.838, lng: 106.665 },
  { name: 'Bình Tân', lat: 10.765, lng: 106.603 },
  { name: 'TP Thủ Đức', lat: 10.85, lng: 106.76 },
  { name: 'Nhà Bè', lat: 10.695, lng: 106.735 },
  { name: 'Hóc Môn', lat: 10.886, lng: 106.594 },
  { name: 'Bình Chánh', lat: 10.687, lng: 106.594 },
  { name: 'Củ Chi', lat: 10.973, lng: 106.493 },
  { name: 'Cần Giờ', lat: 10.508, lng: 106.863 },
];

const EARTH_RADIUS_KM = 6371;

export function nearestDistrict(lat: number, lng: number): DistrictCenter {
  let best = HCMC_DISTRICTS[0]!;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const district of HCMC_DISTRICTS) {
    const distance = haversineKm(lat, lng, district.lat, district.lng);
    if (distance < bestDistance) {
      best = district;
      bestDistance = distance;
    }
  }
  return best;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}
