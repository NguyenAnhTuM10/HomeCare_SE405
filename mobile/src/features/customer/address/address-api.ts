/**
 * Lớp gọi API sổ địa chỉ của khách (HC-32), dùng chung cho màn Đặt lịch và màn Hồ sơ.
 * Server lọc theo chủ sở hữu và tự chọn địa chỉ mặc định, app chỉ gửi id và nội dung.
 */
import { addressSuggestionSchema, type AddressInput, type AddressView } from '@homecare/shared';
import { api } from '@/lib/api-client';

export function listAddresses() {
  return api<AddressView[]>('/addresses');
}

/** Gợi ý địa chỉ từ tọa độ; ô `null` là bản đồ không biết. */
export async function reverseAddress({ lat, lng }: { lat: number; lng: number }) {
  return addressSuggestionSchema.parse(
    await api<unknown>(`/addresses/reverse?lat=${lat}&lng=${lng}`),
  );
}

export function createAddress(body: AddressInput) {
  return api<AddressView>('/addresses', { method: 'POST', body });
}

export function updateAddress(id: string, body: AddressInput) {
  return api<AddressView>(`/addresses/${encodeURIComponent(id)}`, { method: 'PUT', body });
}

export function removeAddress(id: string) {
  return api<void>(`/addresses/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function setDefaultAddress(id: string) {
  return api<AddressView>(`/addresses/${encodeURIComponent(id)}/default`, { method: 'PUT' });
}
