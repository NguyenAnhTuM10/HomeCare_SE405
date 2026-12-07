// Unit test BookingQueryService (HC-18, PR #36): khóa dòng trước khi đọc, trả object phẳng, 404 khi không có.
// HC-33 vòng 1: kiểm hợp đồng đọc lịch bận cho HC-31 bằng Repository giả lập.
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { CatalogService } from '../../catalog';
import type { BookingRepository } from '../repository/booking.repository';
import { BookingQueryService } from './booking-query.service';

// HC-33 thêm catalog cho chi tiết HTTP; hai ca đọc ngữ cảnh nội bộ vẫn chỉ cần booking repository.
const catalog = {} as CatalogService;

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
    return { service: new BookingQueryService(repo, catalog), repo, calls };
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

// HC-45: ngữ cảnh cho chat khách–thợ; endedAt lấy từ lần chuyển sang COMPLETED/CANCELLED gần nhất.
describe('BookingQueryService.getChatContext', () => {
  const completedAt = new Date('2026-12-06T09:00:00Z');

  function setup(found: object | null) {
    const repo = { findChatContext: jest.fn(async () => found) } as unknown as BookingRepository;
    return new BookingQueryService(repo, catalog);
  }

  it('returns who is in the chat and when the booking ended', async () => {
    const service = setup({
      customerId: 'c1',
      technicianId: 't1',
      status: 'COMPLETED',
      statusHistory: [{ createdAt: completedAt }],
    });
    await expect(service.getChatContext('b1')).resolves.toEqual({
      customerId: 'c1',
      technicianId: 't1',
      status: 'COMPLETED',
      endedAt: completedAt,
    });
  });

  it('has no end time while the booking is still running', async () => {
    const service = setup({
      customerId: 'c1',
      technicianId: 't1',
      status: 'IN_PROGRESS',
      statusHistory: [],
    });
    await expect(service.getChatContext('b1')).resolves.toMatchObject({ endedAt: null });
  });

  it('has no end time when an ended booking has no history row', async () => {
    const service = setup({
      customerId: 'c1',
      technicianId: null,
      status: 'CANCELLED',
      statusHistory: [],
    });
    await expect(service.getChatContext('b1')).resolves.toMatchObject({ endedAt: null });
  });

  it('answers null, not 404, when the booking does not exist', async () => {
    await expect(setup(null).getChatContext('missing')).resolves.toBeNull();
  });
});

describe('BookingQueryService.findTechnicianIdsWithOverlappingBookings', () => {
  const scheduledStart = new Date('2026-12-10T09:00:00Z');
  const scheduledEnd = new Date('2026-12-10T10:00:00Z');

  function setup(overlappingTechnicianIds: string[] = []) {
    const findTechnicianIdsWithOverlappingBookings = jest.fn(async () => overlappingTechnicianIds);
    const repo = { findTechnicianIdsWithOverlappingBookings } as unknown as BookingRepository;
    return {
      service: new BookingQueryService(repo, catalog),
      findTechnicianIdsWithOverlappingBookings,
    };
  }

  // Hết ứng viên sau khi lọc thì trả ngay, tránh một lượt truy vấn DB.
  it('returns an empty list without querying the repository', async () => {
    const { service, findTechnicianIdsWithOverlappingBookings } = setup();
    await expect(
      service.findTechnicianIdsWithOverlappingBookings([], scheduledStart, scheduledEnd),
    ).resolves.toEqual([]);
    expect(findTechnicianIdsWithOverlappingBookings).not.toHaveBeenCalled();
  });

  // Khoảng rỗng hoặc đảo chiều trả lỗi 400 ngay tại service, trước khi gọi Repository.
  it.each([scheduledStart, new Date('2026-12-10T08:00:00Z')])(
    'rejects an invalid end time (%s) with a 400 AppException',
    async (end) => {
      const { service, findTechnicianIdsWithOverlappingBookings } = setup();
      const result = service.findTechnicianIdsWithOverlappingBookings(['t1'], scheduledStart, end);

      await expect(result).rejects.toBeInstanceOf(AppException);
      await expect(result).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        status: HttpStatus.BAD_REQUEST,
      });
      expect(findTechnicianIdsWithOverlappingBookings).not.toHaveBeenCalled();
    },
  );

  // Giữ nguyên bộ lọc và transaction của bên gọi, trả mỗi KTV bận đúng một lần.
  it('forwards the arguments and transaction and returns unique ids', async () => {
    const { service, findTechnicianIdsWithOverlappingBookings } = setup(['t1', 't1', 't2']);
    const technicianIds = ['t1', 't2', 't3'];
    const tx = {} as DbClient;

    await expect(
      service.findTechnicianIdsWithOverlappingBookings(
        technicianIds,
        scheduledStart,
        scheduledEnd,
        tx,
      ),
    ).resolves.toEqual(['t1', 't2']);
    expect(findTechnicianIdsWithOverlappingBookings).toHaveBeenCalledWith(
      technicianIds,
      scheduledStart,
      scheduledEnd,
      tx,
    );
  });
});
