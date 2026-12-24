/** Lựa chọn public theo spec đơn KTV §2. Tên quận đồng bộ với AREA_SUGGESTIONS của admin. */
import type { ApplicationSkill } from '@homecare/shared';

export const SKILL_LABELS: Record<ApplicationSkill, string> = {
  CLEANING: 'Dọn dẹp',
  REPAIR: 'Sửa chữa',
  APPLIANCE: 'Thiết bị gia dụng',
};

export const AREA_SUGGESTIONS = [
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
] as const;
