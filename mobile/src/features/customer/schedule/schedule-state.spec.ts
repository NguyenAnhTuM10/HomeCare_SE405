import { TAB_STATUSES, type BookingDetail } from '@homecare/shared';
import {
  allowedActions,
  bookingDetailDisplay,
  canRebookTechnician,
  disputeWindow,
  mergeBookingPage,
  paymentLine,
  nextScheduleAttempt,
  paymentButton,
  scheduleTabs,
  shouldSwitchTab,
} from './schedule-state';

const booking = {
  status: 'ASSIGNED',
  paymentStatus: 'UNPAID',
  warrantyRedo: false,
  scheduledStart: '2026-12-12T09:00:00.000Z',
  total: 215_000,
  service: { domain: 'CLEANING' },
} as const satisfies Pick<
  BookingDetail,
  'status' | 'paymentStatus' | 'warrantyRedo' | 'scheduledStart' | 'total'
> & { service: Pick<BookingDetail['service'], 'domain'> };

it('labels a warranty redo free and offers a review after completion', () => {
  const technician = { id: 'tech', name: 'Kỹ thuật viên' };
  const redo = { ...booking, technician, warrantyRedo: true, status: 'COMPLETED' } as const;
  expect(bookingDetailDisplay(redo)).toEqual({
    paymentLabel: 'Miễn phí (bảo hành)',
    reviewTechnician: technician,
  });
  expect(bookingDetailDisplay({ ...redo, status: 'IN_PROGRESS' }).reviewTechnician).toBeNull();
  expect(bookingDetailDisplay({ ...redo, technician: null }).reviewTechnician).toBeNull();
  expect(bookingDetailDisplay({ ...redo, warrantyRedo: false })).toEqual({
    paymentLabel: 'Chưa thanh toán',
    reviewTechnician: null,
  });
  expect(bookingDetailDisplay({ ...redo, warrantyRedo: false, paymentStatus: 'PAID' })).toEqual({
    paymentLabel: 'Đã thanh toán',
    reviewTechnician: technician,
  });
});

// HC-99: giữ hai mốc cuối hạn, không dùng giờ hẹn thay thời điểm hoàn tất.
it('lọc khiếu nại theo trạng thái, thời hạn và dịch vụ', () => {
  const day = 86400000;
  const repair = {
    status: 'COMPLETED',
    service: { domain: 'REPAIR' },
    completedAt: new Date(0).toISOString(),
  } as const;
  expect(disputeWindow({ ...repair, status: 'WORK_DONE' }, 0)).toBeNull();
  expect(disputeWindow({ ...repair, completedAt: null }, 8 * day)).toBe('standard');
  expect(disputeWindow(repair, day)).toBe('standard');
  expect(disputeWindow({ ...repair, service: { domain: 'CLEANING' } }, day + 1)).toBeNull();
  expect(disputeWindow(repair, day + 1)).toBe('warranty');
  expect(disputeWindow(repair, 7 * day)).toBe('warranty');
  expect(disputeWindow(repair, 7 * day + 1)).toBeNull();
});

const tabForStatus = (status: BookingDetail['status']) =>
  scheduleTabs.find(({ id }) => (TAB_STATUSES[id] as readonly string[]).includes(status))?.id;

it('ignores a press on the tab that is already selected', () => {
  // Bấm lại tab đang chọn không được xóa danh sách vì sẽ không có lần tải lại nào.
  expect(shouldSwitchTab('upcoming', 'upcoming')).toBe(false);
  expect(shouldSwitchTab('upcoming', 'done')).toBe(true);
});

it('offers satisfaction only for bookings paid through the gateway', () => {
  const paid = { ...booking, status: 'COMPLETED', paymentStatus: 'PAID' } as const;
  expect(allowedActions(paid, 'GATEWAY').satisfaction).toBe(true);
  expect(allowedActions(paid, 'CASH').satisfaction).toBe(false);
  // Chưa tải được phương thức thì ẩn nút, không đoán.
  expect(allowedActions(paid, undefined).satisfaction).toBe(false);
});

it('maps every server booking status to one tab', () => {
  expect(tabForStatus('PENDING_DISPATCH')).toBe('upcoming');
  expect(tabForStatus('ASSIGNED')).toBe('upcoming');
  expect(tabForStatus('EN_ROUTE')).toBe('active');
  expect(tabForStatus('ARRIVED')).toBe('active');
  expect(tabForStatus('IN_PROGRESS')).toBe('active');
  expect(tabForStatus('WORK_DONE')).toBe('active');
  expect(tabForStatus('COMPLETED')).toBe('done');
  expect(tabForStatus('CANCELLED')).toBe('cancelled');
});

it('offers only transitions allowed for the current status and time', () => {
  const now = Date.parse('2026-12-12T06:00:00.000Z');
  expect(allowedActions(booking, undefined, now)).toEqual({
    cancel: true,
    reschedule: true,
    tracking: false,
    payment: true,
    satisfaction: false,
  });
  expect(
    allowedActions(booking, undefined, Date.parse('2026-12-12T08:00:00.000Z')).reschedule,
  ).toBe(false);
  expect(allowedActions({ ...booking, status: 'EN_ROUTE' }, undefined, now)).toMatchObject({
    cancel: true,
    reschedule: false,
    tracking: true,
  });
  expect(allowedActions({ ...booking, status: 'WORK_DONE' }, undefined, now)).toMatchObject({
    cancel: false,
    payment: true,
    satisfaction: false,
  });
  expect(
    allowedActions({ ...booking, status: 'COMPLETED', paymentStatus: 'PAID' }, 'GATEWAY', now),
  ).toMatchObject({
    satisfaction: true,
    payment: false,
  });
  expect(allowedActions({ ...booking, status: 'CANCELLED' }, undefined, now)).toEqual({
    cancel: false,
    reschedule: false,
    tracking: false,
    payment: false,
    satisfaction: false,
  });
});

it('appends pages once, keeping the last cursor', () => {
  const first = { items: [{ id: 'a' }], nextCursor: 'a' } as never;
  const second = { items: [{ id: 'a' }, { id: 'b' }], nextCursor: null } as never;
  expect(mergeBookingPage(first, second).items.map((item) => item.id)).toEqual(['a', 'b']);
  expect(mergeBookingPage(first, second).nextCursor).toBeNull();
});

it('reuses an action key only for the same booking and body', () => {
  let number = 0;
  const createKey = () => `key-${++number}`;
  const first = nextScheduleAttempt(null, 'booking-a', 'cancel', 'reason', createKey);
  expect(nextScheduleAttempt(first, 'booking-a', 'cancel', 'reason', createKey)).toBe(first);
  expect(nextScheduleAttempt(first, 'booking-b', 'cancel', 'reason', createKey).key).toBe('key-2');
  expect(nextScheduleAttempt(first, 'booking-a', 'cancel', 'new reason', createKey).key).toBe(
    'key-3',
  );
});

// HC-105 AC6/7: nhãn nút thanh toán theo khoản tiền mặt gần nhất.
it('labels the payment button by the latest cash payment', () => {
  expect(paymentButton(null)).toEqual({ label: 'Thanh toán' });
  expect(paymentButton(null, 'ASSIGNED')).toEqual({ label: 'Trả trước qua app' });
  expect(paymentButton({ method: 'GATEWAY', status: 'PENDING' })).toEqual({ label: 'Thanh toán' });
  expect(paymentButton({ method: 'CASH', status: 'PENDING' })).toEqual({
    label: 'Xác nhận đã trả tiền mặt',
  });
  // Không mời trả khi đang tranh chấp, nhưng vẫn còn lối vào xem để không thành ngõ cụt.
  expect(paymentButton({ method: 'CASH', status: 'FAILED' })).toEqual({
    label: 'Xem trạng thái thanh toán',
  });
});

// Spec mục 6.1: lịch kiểm định mới luôn xuất phát từ hồ sơ máy.
it('chỉ cho đặt lại thợ đã làm dịch vụ thường', () => {
  const technician = { id: 'tech', name: 'Kỹ thuật viên' };
  expect(
    canRebookTechnician({ status: 'COMPLETED', technician, service: { domain: 'INSPECTION' } }),
  ).toBe(false);
  expect(
    canRebookTechnician({ status: 'COMPLETED', technician, service: { domain: 'CLEANING' } }),
  ).toBe(true);
  expect(
    canRebookTechnician({ status: 'COMPLETED', technician, service: { domain: 'REPAIR' } }),
  ).toBe(true);
  expect(
    canRebookTechnician({ status: 'CANCELLED', technician, service: { domain: 'REPAIR' } }),
  ).toBe(false);
});

it('chỉ hẹn trả sau khi lịch còn chưa làm xong', () => {
  const base = {
    status: 'ASSIGNED' as const,
    paymentStatus: 'UNPAID' as const,
    warrantyRedo: false,
    technician: null,
    total: 215_000,
    service: { domain: 'CLEANING' as const },
  };
  const later = 'Trả ngay qua app, hoặc trả khi thợ làm xong';
  expect(paymentLine(base, undefined)).toBe(later);
  expect(paymentLine({ ...base, status: 'IN_PROGRESS' }, undefined)).toBe(later);
  expect(paymentLine({ ...base, status: 'WORK_DONE' }, undefined)).toBe(
    'Chưa thanh toán · Chưa chọn phương thức',
  );
  expect(paymentLine({ ...base, status: 'CANCELLED' }, undefined)).not.toBe(later);
  expect(paymentLine({ ...base, warrantyRedo: true }, undefined)).toBe('Miễn phí (bảo hành)');
  expect(paymentLine({ ...base, service: { domain: 'INSPECTION' } }, undefined)).toBe(
    'Thanh toán sau khi thợ làm xong, qua app hoặc tiền mặt',
  );
  expect(paymentLine({ ...base, paymentStatus: 'PAID' }, 'GATEWAY')).toBe(
    'Đã thanh toán · Qua ứng dụng',
  );
  // Trả trước rồi hủy: tiền đã về Ví, không ghi "Đã thanh toán" nữa.
  expect(paymentLine({ ...base, status: 'CANCELLED', paymentStatus: 'PAID' }, 'GATEWAY')).toBe(
    'Đã hoàn vào Ví, trừ phí hủy nếu có',
  );
});
