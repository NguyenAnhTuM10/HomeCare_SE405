/**
 * HC-118: kiểm tra lệnh tạo ca bảo hành theo mục 5.8 với repository giả lập.
 */
import type { AuditService } from '../../../common/audit/audit.service';
import type { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { BookingRepository } from '../repository/booking.repository';
import { BookingWarrantyService } from './booking-warranty.service';

describe('BookingWarrantyService (HC-118)', () => {
  const input = { disputeId: 'dispute', parentBookingId: 'parent' };
  const tx = {} as DbClient;
  const parent = {
    status: 'COMPLETED',
    scheduledStart: new Date('2026-12-21T10:00:00+07:00'),
    scheduledEnd: new Date('2026-12-21T11:00:00+07:00'),
  };
  const inserted = {
    id: '019b0aa4-06e0-7000-8000-000000000001',
    customerId: '019b0aa4-06e0-7000-8000-000000000002',
    serviceId: '019b0aa4-06e0-7000-8000-000000000003',
    preferredTechnicianId: null,
    status: 'PENDING_DISPATCH',
    scheduledStart: parent.scheduledStart,
    scheduledEnd: parent.scheduledEnd,
  };
  const bookings = {
    findRedoByDispute: jest.fn(),
    findById: jest.fn(),
    insertRedo: jest.fn(),
    addStatusHistory: jest.fn(),
  };
  const audit = { record: jest.fn() };
  const outbox = { enqueue: jest.fn() };
  const service = new BookingWarrantyService(
    bookings as unknown as BookingRepository,
    audit as unknown as AuditService,
    outbox as unknown as OutboxService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    bookings.findRedoByDispute.mockResolvedValue(null);
    bookings.findById.mockResolvedValue(parent);
    bookings.insertRedo.mockResolvedValue(inserted);
  });

  afterEach(() => jest.useRealTimers());

  // Phát lại cùng khiếu nại dùng ca đã tạo và không lặp lại tác vụ trong transaction.
  it('returns the original redo and emits booking.created once', async () => {
    const first = await service.createRedo(input, tx);
    bookings.findRedoByDispute.mockResolvedValue(first);
    await expect(service.createRedo(input, tx)).resolves.toBe(first);
    expect(bookings.insertRedo).toHaveBeenCalledTimes(1);
    expect(bookings.addStatusHistory).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ type: 'booking.created' }),
    );
  });

  // Caller thua khóa UNIQUE đọc lại ca đã tạo mà không ghi thêm outbox.
  it('returns the concurrent winner when the insert was skipped', async () => {
    bookings.findRedoByDispute.mockResolvedValueOnce(null).mockResolvedValueOnce(inserted);
    bookings.insertRedo.mockResolvedValue(undefined);

    await expect(service.createRedo(input, tx)).resolves.toBe(inserted);
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  // Chỉ ca đã hoàn tất mới có thể làm lại theo mục 5.8.
  it.each([null, { status: 'WORK_DONE' }])('rejects an invalid parent (%j)', async (record) => {
    bookings.findById.mockResolvedValue(record);
    await expect(service.createRedo(input, tx)).rejects.toMatchObject({
      code: 'BOOKING_REDO_PARENT_INVALID',
    });
    expect(bookings.insertRedo).not.toHaveBeenCalled();
  });

  // HC-121: ca làm lại giữ phiên bản checklist của ca gốc (kể cả null khi dịch vụ chưa có mẫu).
  it.each(['019b0aa4-06e0-7000-8000-0000000000c1', null])(
    'copies the parent checklist template (%s)',
    async (checklistTemplateId) => {
      bookings.findById.mockResolvedValue({ ...parent, checklistTemplateId });
      await service.createRedo(input, tx);
      expect(bookings.insertRedo).toHaveBeenCalledWith(
        expect.objectContaining({ checklistTemplateId }),
        tx,
      );
    },
  );

  // Làm tròn theo mục 5.1, bao gồm mốc đúng nửa giờ.
  it.each([
    ['09:10', '11:30'],
    ['09:30', '11:30'],
    ['09:31', '12:00'],
  ])('schedules %s at %s (UTC+7)', async (time, expected) => {
    jest.useFakeTimers({ now: new Date(`2026-12-22T${time}:00+07:00`) });
    await service.createRedo(input, tx);
    const scheduledStart = new Date(`2026-12-22T${expected}:00+07:00`);
    expect(bookings.insertRedo).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + 60 * 60_000),
      }),
      tx,
    );
  });
});
