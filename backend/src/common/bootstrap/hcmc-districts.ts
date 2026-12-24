/**
 * Quận/huyện TP.HCM kèm tọa độ tâm (HC-41), dùng chung cho seed và gợi ý quận khi khách lấy vị trí.
 * Điều phối so quận của địa chỉ với khu vực phục vụ của KTV, nên tên ở đây phải khớp tên khu vực đó.
 * Tâm chỉ là điểm gần đúng: chỉ dùng để gợi ý, khách luôn sửa lại được.
 */
export const hcmcDistricts: Array<{ name: string; lat: number; lng: number; favorite: string }> = [
  { name: 'Quận 1', lat: 10.7769, lng: 106.7009, favorite: 'cleaning-deep-home' },
  { name: 'Quận 3', lat: 10.784, lng: 106.684, favorite: 'cleaning-aircon' },
  { name: 'Quận 4', lat: 10.757, lng: 106.705, favorite: 'repair-water' },
  { name: 'Quận 5', lat: 10.754, lng: 106.663, favorite: 'cleaning-kitchen' },
  { name: 'Quận 6', lat: 10.746, lng: 106.635, favorite: 'repair-electric' },
  { name: 'Quận 7', lat: 10.734, lng: 106.721, favorite: 'cleaning-aircon' },
  { name: 'Quận 8', lat: 10.74, lng: 106.66, favorite: 'appliance-fridge' },
  { name: 'Quận 10', lat: 10.772, lng: 106.668, favorite: 'cleaning-bathroom' },
  { name: 'Quận 11', lat: 10.763, lng: 106.65, favorite: 'repair-washer' },
  { name: 'Quận 12', lat: 10.867, lng: 106.641, favorite: 'cleaning-sofa' },
  { name: 'Bình Thạnh', lat: 10.81, lng: 106.709, favorite: 'cleaning-aircon' },
  { name: 'Phú Nhuận', lat: 10.799, lng: 106.68, favorite: 'cleaning-deep-home' },
  { name: 'Tân Bình', lat: 10.801, lng: 106.652, favorite: 'appliance-maintenance' },
  { name: 'Tân Phú', lat: 10.79, lng: 106.628, favorite: 'repair-aircon' },
  { name: 'Gò Vấp', lat: 10.838, lng: 106.665, favorite: 'cleaning-aircon' },
  { name: 'Bình Tân', lat: 10.765, lng: 106.603, favorite: 'repair-water' },
  { name: 'TP Thủ Đức', lat: 10.85, lng: 106.76, favorite: 'cleaning-deep-home' },
  { name: 'Nhà Bè', lat: 10.695, lng: 106.735, favorite: 'cleaning-sofa' },
  { name: 'Hóc Môn', lat: 10.886, lng: 106.594, favorite: 'repair-general' },
  { name: 'Bình Chánh', lat: 10.687, lng: 106.594, favorite: 'cleaning-bathroom' },
  { name: 'Củ Chi', lat: 10.973, lng: 106.493, favorite: 'repair-electric' },
  { name: 'Cần Giờ', lat: 10.508, lng: 106.863, favorite: 'cleaning-balcony-glass' },
];
