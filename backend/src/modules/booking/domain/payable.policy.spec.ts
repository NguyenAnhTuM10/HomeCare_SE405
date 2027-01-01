import type { BookingStatus } from '@homecare/shared';
import { isPayable } from './payable.policy';

const booking = {
  status: 'PENDING_DISPATCH' as BookingStatus,
  paymentStatus: 'UNPAID' as const,
  total: 195_000,
  serviceDomain: 'REPAIR' as const,
};

it.each([
  'PENDING_DISPATCH',
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'WORK_DONE',
] as const)('takes a payment while the booking is %s', (status) =>
  expect(isPayable({ ...booking, status })).toBe(true),
);

it.each([
  ['cancelled', { status: 'CANCELLED' as const }],
  ['completed', { status: 'COMPLETED' as const }],
  ['already paid', { paymentStatus: 'PAID' as const }],
  ['a free redo', { total: 0 }],
])('refuses when the booking is %s', (_case, change) =>
  expect(isPayable({ ...booking, ...change })).toBe(false),
);

it('waits for the final price of an inspection', () => {
  const inspection = { ...booking, serviceDomain: 'INSPECTION' as const };
  expect(isPayable({ ...inspection, status: 'IN_PROGRESS' })).toBe(false);
  expect(isPayable({ ...inspection, status: 'WORK_DONE' })).toBe(true);
});
