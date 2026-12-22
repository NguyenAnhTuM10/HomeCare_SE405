// Unit test (không cần DB) cho bảng trạng thái booking: kiểm mọi cặp (from, to, actor) đúng luật
// ở docs/specs/luong-nghiep-vu.md mục 4, và từng guard từ chối đúng mã lỗi. HC-18, PR #36.
import { BookingStatus, requiredJobChecklist } from '@homecare/shared';
import { assertTransition, type ActorKind, type TransitionContext } from './booking.state';

const states = [
  'PENDING_DISPATCH',
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'WORK_DONE',
  'COMPLETED',
  'CANCELLED',
] as const;
const actors: ActorKind[] = ['CUSTOMER', 'TECHNICIAN', 'ADMIN', 'SYSTEM'];
const allowed: Record<string, ActorKind[]> = {
  'PENDING_DISPATCH:ASSIGNED': ['TECHNICIAN', 'ADMIN'],
  'ASSIGNED:PENDING_DISPATCH': ['TECHNICIAN', 'CUSTOMER'],
  'ASSIGNED:EN_ROUTE': ['TECHNICIAN'],
  'EN_ROUTE:ARRIVED': ['TECHNICIAN', 'SYSTEM'],
  'ARRIVED:WORK_DONE': ['TECHNICIAN'],
  'ARRIVED:IN_PROGRESS': ['TECHNICIAN'],
  'IN_PROGRESS:WORK_DONE': ['TECHNICIAN'],
  'WORK_DONE:COMPLETED': ['SYSTEM'],
  'PENDING_DISPATCH:CANCELLED': ['CUSTOMER', 'ADMIN', 'SYSTEM'],
  'ASSIGNED:CANCELLED': ['CUSTOMER', 'ADMIN', 'SYSTEM'],
  'EN_ROUTE:CANCELLED': ['CUSTOMER', 'ADMIN', 'SYSTEM'],
  'ARRIVED:CANCELLED': ['CUSTOMER', 'TECHNICIAN', 'ADMIN', 'SYSTEM'],
};
const now = new Date('2026-12-05T00:00:00Z');
const snapshot = (status: BookingStatus) => ({
  status,
  customerId: 'C1',
  technicianId: 'T1',
  scheduledStart: new Date(now.getTime() + 2 * 3600000),
});
const context: TransitionContext = {
  technicianId: 'T1',
  rescheduling: true,
  dispatchSuspended: false,
  reason: 'Reason',
  cancelReasonCode: 'CUSTOMER_NO_SHOW',
  manualArrival: true,
  serviceDomain: 'REPAIR',
  quoteDecided: true,
  inspectionOnly: true,
  checkedItems: ['scope', 'result', 'cleanup'],
  photosComplete: true,
  paymentConfirmed: true,
};
const codeOf = (fn: () => void) => {
  try {
    fn();
    return null;
  } catch (error) {
    return (error as { code: string }).code;
  }
};
describe('booking transition matrix', () => {
  it.each([
    { parentBookingId: 'parent', total: 0, expected: null },
    { parentBookingId: null, total: 0, expected: 'BOOKING_GUARD_FAILED' },
    { parentBookingId: 'parent', total: 1000, expected: 'BOOKING_GUARD_FAILED' },
  ])(
    'waives quote and payment guards only for a free redo ($parentBookingId, $total)',
    ({ parentBookingId, total, expected }) => {
      expect(
        codeOf(() =>
          assertTransition(
            { ...snapshot('ARRIVED'), parentBookingId, total },
            'IN_PROGRESS',
            { kind: 'TECHNICIAN', id: 'T1' },
            { serviceDomain: 'REPAIR' },
            now,
          ),
        ),
      ).toBe(expected);
      expect(
        codeOf(() =>
          assertTransition(
            { ...snapshot('WORK_DONE'), parentBookingId, total },
            'COMPLETED',
            { kind: 'SYSTEM' },
            {},
            now,
          ),
        ),
      ).toBe(expected);
    },
  );

  // Chặn quên cập nhật test khi thêm/bớt trạng thái trong packages/shared.
  it('covers all shared statuses', () => expect(states).toEqual(Object.values(BookingStatus)));
  // Ma trận đầy đủ 8x8x4: cặp không có trong bảng `allowed` phải bị INVALID_TRANSITION, sai actor phải bị FORBIDDEN (deny by default).
  it.each(
    states.flatMap((from) => states.flatMap((to) => actors.map((kind) => ({ from, to, kind })))),
  )('$from -> $to by $kind', ({ from, to, kind }) => {
    const permitted = allowed[from + ':' + to];
    const expected = !permitted
      ? 'BOOKING_INVALID_TRANSITION'
      : permitted.includes(kind)
        ? null
        : 'BOOKING_TRANSITION_FORBIDDEN';
    expect(
      codeOf(() =>
        assertTransition(
          snapshot(from),
          to,
          { kind, id: kind === 'TECHNICIAN' ? 'T1' : 'C1' },
          context,
          now,
        ),
      ),
    ).toBe(expected);
  });
  // Mỗi dòng: bỏ/thiếu đúng một điều kiện (giờ xuất phát, ownership, lý do, ảnh, thanh toán...) thì guard phải ném đúng mã lỗi.
  it.each([
    [
      'ASSIGNED',
      'EN_ROUTE',
      'TECHNICIAN',
      { scheduledStart: new Date(now.getTime() + 4 * 3600000) },
      {},
      'BOOKING_GUARD_FAILED',
    ],
    [
      'ASSIGNED',
      'EN_ROUTE',
      'TECHNICIAN',
      { scheduledStart: new Date(now.getTime() + 3 * 3600000 + 1) },
      {},
      'BOOKING_GUARD_FAILED',
    ],
    ['PENDING_DISPATCH', 'ASSIGNED', 'ADMIN', {}, { reason: ' ' }, 'BOOKING_REASON_REQUIRED'],
    ['ASSIGNED', 'PENDING_DISPATCH', 'TECHNICIAN', {}, { reason: ' ' }, 'BOOKING_REASON_REQUIRED'],
    [
      'ASSIGNED',
      'PENDING_DISPATCH',
      'CUSTOMER',
      {},
      { rescheduling: undefined },
      'BOOKING_GUARD_FAILED',
    ],
    [
      'PENDING_DISPATCH',
      'CANCELLED',
      'CUSTOMER',
      {},
      { cancelReasonCode: undefined },
      'BOOKING_REASON_REQUIRED',
    ],
    [
      'ASSIGNED',
      'EN_ROUTE',
      'TECHNICIAN',
      { technicianId: 'T2' },
      {},
      'BOOKING_TRANSITION_FORBIDDEN',
    ],
    ['ASSIGNED', 'CANCELLED', 'CUSTOMER', { customerId: 'C2' }, {}, 'BOOKING_TRANSITION_FORBIDDEN'],
    [
      'EN_ROUTE',
      'ARRIVED',
      'TECHNICIAN',
      {},
      { manualArrival: undefined },
      'BOOKING_TRANSITION_FORBIDDEN',
    ],
    [
      'PENDING_DISPATCH',
      'ASSIGNED',
      'ADMIN',
      {},
      { technicianId: undefined },
      'BOOKING_GUARD_FAILED',
    ],
    [
      'PENDING_DISPATCH',
      'ASSIGNED',
      'TECHNICIAN',
      {},
      { technicianId: 'T2' },
      'BOOKING_TRANSITION_FORBIDDEN',
    ],
    [
      'PENDING_DISPATCH',
      'ASSIGNED',
      'ADMIN',
      {},
      { dispatchSuspended: true },
      'BOOKING_GUARD_FAILED',
    ],
    [
      'PENDING_DISPATCH',
      'ASSIGNED',
      'ADMIN',
      {},
      { dispatchSuspended: undefined },
      'BOOKING_GUARD_FAILED',
    ],
    [
      'ARRIVED',
      'IN_PROGRESS',
      'TECHNICIAN',
      {},
      { quoteDecided: undefined },
      'BOOKING_GUARD_FAILED',
    ],
    [
      'ARRIVED',
      'IN_PROGRESS',
      'TECHNICIAN',
      {},
      { serviceDomain: undefined },
      'BOOKING_GUARD_FAILED',
    ],
    [
      'IN_PROGRESS',
      'WORK_DONE',
      'TECHNICIAN',
      {},
      { checkedItems: ['scope', 'scope', 'result'] },
      'TECHNICIAN_CHECKLIST_INCOMPLETE',
    ],
    [
      'ARRIVED',
      'WORK_DONE',
      'TECHNICIAN',
      {},
      { checkedItems: undefined },
      'TECHNICIAN_CHECKLIST_INCOMPLETE',
    ],
    [
      'IN_PROGRESS',
      'WORK_DONE',
      'TECHNICIAN',
      {},
      { photosComplete: undefined },
      'BOOKING_GUARD_FAILED',
    ],
    [
      'WORK_DONE',
      'COMPLETED',
      'SYSTEM',
      {},
      { paymentConfirmed: undefined },
      'BOOKING_GUARD_FAILED',
    ],
    [
      'ARRIVED',
      'CANCELLED',
      'TECHNICIAN',
      {},
      { cancelReasonCode: 'OTHER' },
      'BOOKING_GUARD_FAILED',
    ],
  ] as const)('rejects guard %s -> %s (%s) %#', (from, to, kind, patch, ctx, expected) => {
    expect(
      codeOf(() =>
        assertTransition(
          { ...snapshot(from), ...patch },
          to,
          { kind, id: kind === 'TECHNICIAN' ? 'T1' : 'C1' },
          { ...context, ...ctx },
          now,
        ),
      ),
    ).toBe(expected);
  });
  // Biên của luật 3 giờ: đúng 3h trước giờ hẹn vẫn được đi.
  it.each([-30 * 60000, 0, 3 * 3600000])('allows departure at boundary %i', (offset) => {
    expect(() =>
      assertTransition(
        { ...snapshot('ASSIGNED'), scheduledStart: new Date(now.getTime() + offset) },
        'EN_ROUTE',
        { kind: 'TECHNICIAN', id: 'T1' },
        context,
        now,
      ),
    ).not.toThrow();
  });
  // KTV bấm quá sớm phải đọc được luật, không chỉ thấy "chưa đủ điều kiện".
  it('explains the departure window when leaving too early', () => {
    expect(() =>
      assertTransition(
        { ...snapshot('ASSIGNED'), scheduledStart: new Date(now.getTime() + 4 * 3600000) },
        'EN_ROUTE',
        { kind: 'TECHNICIAN', id: 'T1' },
        context,
        now,
      ),
    ).toThrow('trong vòng 3 giờ trước giờ hẹn');
  });
  // Ngoại lệ hợp lệ: vệ sinh không cần báo giá (BKG-1); hệ thống báo ARRIVED không cần cờ manualArrival.
  it('allows cleaning without quote and system arrival without manual flag', () => {
    expect(() =>
      assertTransition(
        snapshot('ARRIVED'),
        'IN_PROGRESS',
        { kind: 'TECHNICIAN', id: 'T1' },
        { serviceDomain: 'CLEANING' },
        now,
      ),
    ).not.toThrow();
    expect(() =>
      assertTransition(snapshot('EN_ROUTE'), 'ARRIVED', { kind: 'SYSTEM' }, {}, now),
    ).not.toThrow();
  });
});

// Spec resale §6.1: kiểm định được bắt đầu ngay, nhưng chỉ báo xong khi đủ ảnh và phiếu.
describe('INSPECTION transitions', () => {
  const actor = { kind: 'TECHNICIAN', id: 'T1' } as const;
  // HC-122: ba mục kiểm chung vẫn bắt buộc, tích đủ để ca này chỉ xét ảnh và phiếu.
  const checkedItems = requiredJobChecklist.map(({ id }) => id);

  it.each([
    ['INSPECTION', null],
    ['APPLIANCE', 'BOOKING_GUARD_FAILED'],
  ] as const)('%s start without a quote', (serviceDomain, expected) => {
    expect(
      codeOf(() =>
        assertTransition(snapshot('ARRIVED'), 'IN_PROGRESS', actor, { serviceDomain }, now),
      ),
    ).toBe(expected);
  });

  it.each([
    ['INSPECTION', true, undefined, 'BOOKING_GUARD_FAILED'],
    ['INSPECTION', false, true, 'BOOKING_GUARD_FAILED'],
    ['INSPECTION', true, true, null],
    ['CLEANING', true, undefined, null],
  ] as const)(
    '%s finish with photos=%s and report=%s',
    (serviceDomain, photosComplete, inspectionReported, expected) => {
      expect(
        codeOf(() =>
          assertTransition(
            snapshot('IN_PROGRESS'),
            'WORK_DONE',
            actor,
            { serviceDomain, photosComplete, inspectionReported, checkedItems },
            now,
          ),
        ),
      ).toBe(expected);
    },
  );
});
