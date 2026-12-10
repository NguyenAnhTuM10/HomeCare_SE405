import type { AddressInput, AddressView, ProfileView } from '@homecare/shared';
import type { AccountContact } from '../../identity';
import type { Address } from '../../../generated/prisma/client';

/** "12 Nguyễn Văn Linh, Quận 7, TP.HCM" — cùng dạng chuỗi `address` của mock web. */
export function formatAddressLine(
  address: Pick<Address, 'line1' | 'ward' | 'district' | 'city'>,
): string {
  return [address.line1, address.ward, address.district, address.city]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(', ');
}

export function toAddressView(address: Address, defaultAddressId: string | null): AddressView {
  return {
    id: address.id,
    label: address.label,
    line1: address.line1,
    ward: address.ward,
    district: address.district,
    city: address.city,
    lat: address.lat,
    lng: address.lng,
    isDefault: address.id === defaultAddressId,
    createdAt: address.createdAt.toISOString(),
  };
}

export function toProfileView(
  account: AccountContact,
  defaultAddress: Address | null,
): ProfileView {
  return {
    id: account.id,
    name: account.fullName,
    phone: account.phone,
    email: account.email,
    address: defaultAddress ? formatAddressLine(defaultAddress) : null,
    updatedAt: account.updatedAt.toISOString(),
  };
}

/** Toạ độ làm tròn 5 chữ số thập phân (~1 m) trước khi lưu để tránh nhiễu GPS. */
export function normalizeAddressInput(input: AddressInput): AddressInput {
  return { ...input, lat: roundCoordinate(input.lat), lng: roundCoordinate(input.lng) };
}

function roundCoordinate(value: number): number {
  return Math.round(value * 100_000) / 100_000;
}
