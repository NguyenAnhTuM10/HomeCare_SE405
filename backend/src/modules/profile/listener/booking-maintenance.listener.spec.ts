import { ProfileService } from '../service/profile.service';
import { BookingMaintenanceListener } from './booking-maintenance.listener';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const event = (to: string) => ({
  bookingId: id(1),
  from: 'WORK_DONE',
  to,
  actorId: null,
  actorRole: 'SYSTEM',
  version: 3,
  technicianId: id(3),
  customerId: id(2),
});
const completedAt = new Date('2026-12-20T03:00:00.000Z');

function setup(booking: { deviceId?: string | null; domain?: string; device?: boolean } = {}) {
  const rows = new Set<string>();
  const repository = {
    findOwnedDevice: jest
      .fn()
      .mockResolvedValue(
        booking.device === false
          ? null
          : { id: id(4), type: 'Máy lạnh', createdAt: completedAt, lastServicedAt: null },
      ),
    findDeviceTypes: jest.fn().mockResolvedValue([]),
    // Mô phỏng khóa duy nhất (device_id, booking_id) với skipDuplicates.
    createDeviceMaintenance: jest.fn((data: { deviceId: string; bookingId: string }) => {
      const key = `${data.deviceId}:${data.bookingId}`;
      const inserted = !rows.has(key);
      rows.add(key);
      return Promise.resolve(inserted);
    }),
    setDeviceHealth: jest.fn(),
    closeAutoReminders: jest.fn(),
  };
  const bookings = {
    getOwnedDetail: jest.fn().mockResolvedValue({
      status: 'COMPLETED',
      deviceId: booking.deviceId === undefined ? id(4) : booking.deviceId,
      service: { id: id(5), title: 'Vệ sinh máy lạnh', domain: booking.domain ?? 'CLEANING' },
    }),
    getDisputeContext: jest.fn().mockResolvedValue({ completedAt }),
  };
  const outbox = { enqueue: jest.fn() };
  const service = new ProfileService(
    { $transaction: (run: (tx: object) => unknown) => run({}) } as never,
    repository as never,
    {} as never,
    { record: jest.fn() } as never,
    outbox as never,
    bookings as never,
    {} as never,
  );
  return { listener: new BookingMaintenanceListener(service), repository, bookings, outbox, rows };
}

describe('BookingMaintenanceListener (đợt 1, B4b)', () => {
  it('giao lại sự kiện hai lần chỉ ghi một dòng và một outbox', async () => {
    const { listener, repository, outbox, rows } = setup();
    await listener.onBookingStatus(event('COMPLETED'));
    await listener.onBookingStatus(event('COMPLETED'));

    expect(rows.size).toBe(1);
    expect(repository.createDeviceMaintenance).toHaveBeenCalledWith(
      expect.objectContaining({ performedAt: completedAt, bookingId: id(1), reminderId: null }),
      {},
    );
    expect(repository.setDeviceHealth).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    // Nhắc theo chu kỳ của máy này đóng theo, và chỉ một lần.
    expect(repository.closeAutoReminders).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['lịch kiểm định', { domain: 'INSPECTION' }],
    ['lịch không gắn thiết bị', { deviceId: null }],
    ['thiết bị đã xóa', { device: false }],
  ])('bỏ qua %s', async (_name, options) => {
    const { listener, repository, outbox } = setup(options);
    await listener.onBookingStatus(event('COMPLETED'));
    expect(repository.createDeviceMaintenance).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('không hỏi booking khi trạng thái chưa phải COMPLETED', async () => {
    const { listener, bookings } = setup();
    await listener.onBookingStatus(event('WORK_DONE'));
    expect(bookings.getOwnedDetail).not.toHaveBeenCalled();
  });
});
