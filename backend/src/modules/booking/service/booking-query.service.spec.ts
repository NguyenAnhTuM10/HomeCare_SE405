// Unit test BookingQueryService (HC-18, PR #36): khóa dòng trước khi đọc, trả object phẳng, 404 khi không có.
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { BookingRepository } from '../repository/booking.repository';
import { BookingQueryService } from './booking-query.service';

describe('BookingQueryService.getWorkflowContext', () => {
  const tx = {} as DbClient;
  const row = {
    id: 'b1',
    status: 'ASSIGNED' as const,
    technicianId: 't1',
    customerId: 'c1',
    version: 3,
    scheduledStart: new Date('2026-12-06T08:00:00Z'),
    service: { domain: 'REPAIR' as const },
  };

  function setup(found: typeof row | null) {
    const calls: string[] = [];
    const repo = {
      lockById: jest.fn(async () => {
        calls.push('lock');
      }),
      findWorkflowContext: jest.fn(async () => {
        calls.push('read');
        return found;
      }),
    } as unknown as BookingRepository;
    return { service: new BookingQueryService(repo), repo, calls };
  }

  // Mặc định khóa dòng TRƯỚC khi đọc, trong transaction của caller.
  it('locks the row before reading and returns a flat context', async () => {
    const { service, repo, calls } = setup(row);
    await expect(service.getWorkflowContext('b1', tx)).resolves.toEqual({
      bookingId: 'b1',
      status: 'ASSIGNED',
      technicianId: 't1',
      customerId: 'c1',
      version: 3,
      scheduledStart: row.scheduledStart,
      serviceDomain: 'REPAIR',
    });
    expect(calls).toEqual(['lock', 'read']);
    expect(repo.lockById).toHaveBeenCalledWith('b1', tx);
    expect(repo.findWorkflowContext).toHaveBeenCalledWith('b1', tx);
  });

  it('skips the row lock when lock is false', async () => {
    const { service, calls } = setup(row);
    await service.getWorkflowContext('b1', tx, { lock: false });
    expect(calls).toEqual(['read']);
  });

  // Không có booking -> 404 NOT_FOUND (không phải lỗi 500).
  it('answers 404 when the booking does not exist', async () => {
    const { service } = setup(null);
    await expect(service.getWorkflowContext('missing', tx)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.getWorkflowContext('missing', tx)).rejects.toBeInstanceOf(AppException);
  });
});
