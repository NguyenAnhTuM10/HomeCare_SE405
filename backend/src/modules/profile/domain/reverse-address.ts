/**
 * Layer domain: đổi câu trả lời của Nominatim thành gợi ý địa chỉ (đợt 1, B1/B2).
 * Hàm thuần, do ReverseAddressService gọi. Dữ liệu ngoài không tin cậy nên kiểm bằng zod và cắt độ dài.
 */
import type { AddressSuggestion } from '@homecare/shared';
import { z } from 'zod';
import { hcmcDistricts } from '../../../common/bootstrap/hcmc-districts';

const text = z.string().optional().catch(undefined);
const responseSchema = z.object({
  address: z.object({
    house_number: text,
    road: text,
    suburb: text,
    village: text,
    town: text,
    city: text,
    state: text,
    country_code: text,
  }),
});

export const emptySuggestion = (): AddressSuggestion => ({
  line1: null,
  ward: null,
  district: null,
  city: null,
});

// Độ dài tối đa theo addressInputSchema để gợi ý luôn lưu được.
function clean(value: string | undefined, max: number): string | null {
  return value?.trim().slice(0, max).trim() || null;
}

/** Nominatim không trả quận: lấy quận có tâm gần nhất. Chỉ là gợi ý, khách phải kiểm lại (B2). */
export function nearestDistrict(lat: number, lng: number): string {
  const scale = Math.cos((lat * Math.PI) / 180);
  const squared = (d: { lat: number; lng: number }) =>
    (d.lat - lat) ** 2 + ((d.lng - lng) * scale) ** 2;
  return hcmcDistricts.reduce((best, d) => (squared(d) < squared(best) ? d : best)).name;
}

/** `null` khi câu trả lời không dùng được (để nơi gọi không nhớ đệm). */
export function toAddressSuggestion(
  body: unknown,
  point: { lat: number; lng: number },
): AddressSuggestion | null {
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) return null;
  const a = parsed.data.address;
  if (a.country_code !== 'vn') return emptySuggestion();

  const region = clean(a.state ?? a.city ?? a.town, 100);
  const isHcmc = region?.normalize('NFC') === 'Thành phố Hồ Chí Minh';
  const road = clean(a.road, 200);
  return {
    line1: road ? clean([clean(a.house_number, 20), road].filter(Boolean).join(' '), 200) : null,
    ward: clean(a.suburb ?? a.village, 100),
    district: isHcmc ? nearestDistrict(point.lat, point.lng) : null,
    city: isHcmc ? 'TP.HCM' : region,
  };
}
