// Unit test spec resale 6.1: admin không chọn được REDO cho lịch kiểm định, vẫn hoàn tiền được.
import { DisputeAdminService } from './dispute-admin.service';

const admin = { id: 'admin-1' };

function setup(serviceDomain: 'INSPECTION' | 'REPAIR') {
  const row = {
    id: 'dispute-1',
    bookingId: 'booking-1',
    status: 'REVIEWING',
    outcome: null,
    refundAmount: null,
    version: 1,
  };
  const disputes = {
    findById: jest.fn().mockResolvedValue(row),
    transitionIfVersion: jest.fn(),
  };
  const refunds = { refund: jest.fn() };
  const bookings = { getDisputeContext: jest.fn().mockResolvedValue({ serviceDomain }) };
  const prisma = { $transaction: jest.fn().mockRejectedValue(new Error('reached transaction')) };
  const service = new DisputeAdminService(
    prisma as never,
    disputes as never,
    refunds as never,
    {} as never,
    {} as never,
    {} as never,
    bookings as never,
  );
  return { service, refunds, prisma, bookings };
}

describe('DisputeAdminService.resolve on an inspection booking', () => {
  it('refuses REDO before writing anything', async () => {
    const { service, prisma, refunds } = setup('INSPECTION');
    await expect(
      service.resolve(admin, 'dispute-1', { outcome: 'REDO', note: 'Làm lại' }, 'key'),
    ).rejects.toMatchObject({ code: 'DISPUTE_NOT_ALLOWED', status: 409 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(refunds.refund).not.toHaveBeenCalled();
  });

  it.each(['REFUND', 'NO_ACTION'] as const)('lets %s through', async (outcome) => {
    const { service } = setup('INSPECTION');
    await expect(
      service.resolve(
        admin,
        'dispute-1',
        { outcome, note: 'ok', ...(outcome === 'REFUND' && { refundAmount: 1000 }) },
        'key',
      ),
    ).rejects.toThrow('reached transaction');
  });

  it('keeps REDO for repair', async () => {
    const { service } = setup('REPAIR');
    await expect(
      service.resolve(admin, 'dispute-1', { outcome: 'REDO', note: 'Làm lại' }, 'key'),
    ).rejects.toThrow('reached transaction');
  });
});
