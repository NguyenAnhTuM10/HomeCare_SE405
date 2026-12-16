import { ASSISTANT_DRAFT_TTL_MINUTES } from '@homecare/shared';

/** How long the customer can still press "Xác nhận" on a draft card */
export const DRAFT_TTL_MS = ASSISTANT_DRAFT_TTL_MINUTES * 60_000;

export interface AreaAddress {
  line1: string;
  ward: string | null;
  district: string;
  city: string;
}

/**
 * A saved address as one line, the form technician availability matches its service areas against (a service
 * area such as "Quận 7" is found inside "12 Nguyễn Văn Linh, Tân Phong, Quận 7, TP HCM").
 */
export function addressArea(address: AreaAddress): string {
  return [address.line1, address.ward, address.district, address.city]
    .filter((part): part is string => Boolean(part))
    .join(', ');
}
