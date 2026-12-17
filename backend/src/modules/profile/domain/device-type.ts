import type { ServiceDomain } from '@homecare/shared';
import type { DeviceType } from '../../../generated/prisma/client';
import { normalizeCycleDays } from './device-health';

export interface ResolvedDeviceType {
  /** Tên chuẩn lưu vào Device.type (khớp bảng device_types khi nhận ra). */
  type: string;
  domain: ServiceDomain;
  cycleDays: number;
  serviceCode: string | null;
}

const FALLBACK: ResolvedDeviceType = {
  type: 'Thiết bị',
  domain: 'APPLIANCE',
  cycleDays: 180,
  serviceCode: 'appliance-maintenance',
};

// Từ khóa tiếng Việt để nhận ra loại thiết bị khi app gửi tên hơi khác bảng tra.
// "tủ lạnh" phải đứng trước "lạnh" để không bị nhận nhầm thành máy lạnh (seed cũ từng sai như vậy).
const KEYWORDS: Array<{ match: string; type: string }> = [
  { match: 'tủ lạnh', type: 'Tủ lạnh' },
  { match: 'máy lạnh', type: 'Máy lạnh' },
  { match: 'điều hòa', type: 'Máy lạnh' },
  { match: 'điều hoà', type: 'Máy lạnh' },
  { match: 'máy giặt', type: 'Máy giặt' },
  { match: 'lọc nước', type: 'Máy lọc nước' },
  { match: 'hút mùi', type: 'Máy hút mùi' },
  { match: 'lò vi sóng', type: 'Lò vi sóng' },
  { match: 'nồi cơm', type: 'Nồi cơm điện' },
  { match: 'bếp', type: 'Bếp từ' },
  { match: 'tivi', type: 'Tivi' },
  { match: 'tv', type: 'Tivi' },
  { match: 'quạt', type: 'Quạt' },
];

/**
 * Ghép loại thiết bị với chu kỳ bảo trì trong bảng `device_types`.
 * Không nhận ra thì dùng mặc định 180 ngày và domain APPLIANCE — server vẫn tính được sức khỏe,
 * không chặn khách thêm thiết bị lạ.
 */
export function resolveDeviceType(types: DeviceType[], requestedType: string): ResolvedDeviceType {
  const requested = requestedType.trim();
  const normalized = requested.toLocaleLowerCase('vi');
  const canonical = KEYWORDS.find(({ match }) => normalized.includes(match))?.type ?? requested;
  const found = types.find(
    (type) => type.type.toLocaleLowerCase('vi') === canonical.toLocaleLowerCase('vi'),
  );

  if (found) {
    return {
      type: found.type,
      domain: found.domain,
      cycleDays: normalizeCycleDays(found.cycleDays),
      serviceCode: found.serviceCode,
    };
  }

  return { ...FALLBACK, type: canonical || FALLBACK.type };
}
