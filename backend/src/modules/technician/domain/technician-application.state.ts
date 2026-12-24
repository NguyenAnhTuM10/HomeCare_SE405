/** Bảng nguồn của các chuyển trạng thái hợp lệ theo spec đơn KTV §2. */
import type { ApplicationStatus } from '@homecare/shared';

export const applicationDecisionSource = {
  APPROVED: 'PENDING',
  REJECTED: 'PENDING',
} as const satisfies Record<Exclude<ApplicationStatus, 'PENDING'>, ApplicationStatus>;
