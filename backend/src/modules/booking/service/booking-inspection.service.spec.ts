// Unit test lớp service booking; giả lập repository để đối chiếu các ghi nhận cùng giao dịch.
// Spec resale §6.1, §6.4: lệnh nội bộ đặt kiểm định và cộng phí vào đúng khoản thu.
import type { DbClient } from '../../../common/prisma/prisma.service';
import { BookingInspectionService } from './booking-inspection.service';

describe('BookingInspectionService', () => {
  const tx = {} as DbClient;
  const input = {
    serviceId: 'service',
    addressId: 'address',
    scheduledStart: '2026-12-24T08:00:00Z',
  };
  const setup = (domain = 'INSPECTION', status = 'IN_PROGRESS') => {
    const bookings = {
      lockById: jest.fn(),
      findById: jest.fn().mockResolvedValue({
        serviceId: input.serviceId,
        status,
        version: 2,
        subtotal: 150_000,
        platformFee: 15_000,
        discount: 0,
        total: 165_000,
      }),
      updateStatusIfVersion: jest.fn().mockResolvedValue(1),
      addStatusHistory: jest.fn(),
    };
    const catalog = {
      getServiceSummary: jest.fn().mockResolvedValue({ domain }),
      getResaleListingFee: jest.fn().mockResolvedValue(10_000),
    };
    const command = { createInTx: jest.fn().mockResolvedValue({ id: 'booking' }) };
    const audit = { record: jest.fn() };
    const args = [command, bookings, catalog, audit] as unknown as ConstructorParameters<
      typeof BookingInspectionService
    >;
    return { service: new BookingInspectionService(...args), bookings, command, audit };
  };

  // Đường nội bộ giữ cùng transaction; các nhóm khác phải dùng luồng đặt thông thường.
  it('creates an inspection through the booking command', async () => {
    const { service, command } = setup();
    await expect(service.create('customer', input, tx)).resolves.toEqual({ id: 'booking' });
    expect(command.createInTx).toHaveBeenCalledWith('customer', { ...input, addOnIds: [] }, tx, {
      allowInspection: true,
    });
  });

  it('rejects a different domain on create', async () => {
    const { service, command } = setup('CLEANING');
    await expect(service.create('customer', input, tx)).rejects.toMatchObject({
      code: 'BOOKING_GUARD_FAILED',
    });
    expect(command.createInTx).not.toHaveBeenCalled();
  });

  // Spec resale §6.4: phí đăng tin thuộc phí sàn, không ảnh hưởng cơ sở trả KTV.
  it('updates only platformFee and total, and writes history and audit', async () => {
    const { service, bookings, audit } = setup();
    await expect(service.addListingFee('booking', tx)).resolves.toBe(10_000);
    expect(bookings.lockById).toHaveBeenCalledWith('booking', tx);
    expect(bookings.updateStatusIfVersion).toHaveBeenCalledWith(
      'booking',
      2,
      { platformFee: 25_000, total: 175_000 },
      tx,
    );
    expect(bookings.addStatusHistory).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: 'booking', from: 'IN_PROGRESS', to: 'IN_PROGRESS' }),
      tx,
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'booking.listing_fee_added',
        metadata: { amount: 10_000 },
      }),
      tx,
    );
  });

  it.each([
    ['CLEANING', 'IN_PROGRESS'],
    ['INSPECTION', 'WORK_DONE'],
  ])('rejects adding the fee for %s / %s', async (domain, status) => {
    const { service, bookings } = setup(domain, status);
    await expect(service.addListingFee('booking', tx)).rejects.toMatchObject({
      code: 'BOOKING_GUARD_FAILED',
    });
    expect(bookings.updateStatusIfVersion).not.toHaveBeenCalled();
  });
});
