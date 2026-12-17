// Unit test BookingQueryService (HC-18, PR #36): khóa dòng trước khi đọc, trả object phẳng, 404 khi không có.
// HC-33: kiểm lịch bận cho HC-31 và số lượt đọc khi phân trang lịch của khách bằng mock.
import { HttpStatus } from '@nestjs/common';
import { BookingStatus, type ListBookingsQuery } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { CatalogService } from '../../catalog';
import type { UserDirectoryService } from '../../identity';
import type {
  BookingDetailRow,
  BookingListRow,
  BookingRepository,
} from '../repository/booking.repository';
import { BookingQueryService } from './booking-query.service';

// HC-33 thêm catalog cho chi tiết HTTP; hai ca đọc ngữ cảnh nội bộ vẫn chỉ cần booking repository.
const catalog = {} as CatalogService;
const users = {} as UserDirectoryService;

it('HC-49 hides bookings outside the customer scope', async () => {
  const findTracking = jest.fn().mockResolvedValue(null);
  const service = new BookingQueryService(
    { findTracking } as unknown as BookingRepository,
    catalog,
    users,
  );
  await expect(service.getCustomerTracking('booking', 'other')).rejects.toBeInstanceOf(
    AppException,
  );
  expect(findTracking).toHaveBeenCalledWith('booking', 'other');
});

describe('BookingQueryService.listOwned', () => {
  const start = new Date('2026-12-06T08:00:00Z');
  const cleaning = { id: 's1', title: 'Vệ sinh', domain: 'CLEANING' as const };
  const repair = { id: 's2', title: 'Sửa chữa', domain: 'REPAIR' as const };
  const query: ListBookingsQuery = { tab: 'upcoming', limit: 3 };

  // Cùng một dịch vụ xuất hiện nhiều lần để phát hiện cách tra từng booking thay vì tra theo lô.
  function bookingRow(id: string, serviceId: string = cleaning.id): BookingListRow {
    return {
      id,
      serviceId,
      code: `HC-${id}`,
      status: 'PENDING_DISPATCH',
      paymentStatus: 'UNPAID',
      scheduledStart: start,
      scheduledEnd: new Date('2026-12-06T09:00:00Z'),
      addressSnapshot: { label: 'Nhà', line1: '12 Nguyễn Du', district: 'Quận 1' },
      total: 180_000,
      createdAt: start,
    };
  }

  function setup(rows: BookingListRow[] | null) {
    const findOwnedPage = jest.fn(async () => rows);
    const getServiceSummaries = jest.fn(async () => [repair, cleaning]);
    const bookings = { findOwnedPage } as unknown as BookingRepository;
    const catalog = { getServiceSummaries } as unknown as CatalogService;
    return {
      service: new BookingQueryService(bookings, catalog, users),
      findOwnedPage,
      getServiceSummaries,
    };
  }

  // Mỗi trang đọc booking một lần và chỉ tra catalog theo ID duy nhất của các mục thực trả.
  it('reads one owned page and batches only the services shown on that page', async () => {
    const { service, findOwnedPage, getServiceSummaries } = setup([
      bookingRow('b1'),
      bookingRow('b2', repair.id),
      { ...bookingRow('b3'), addressSnapshot: {} },
      bookingRow('b4', 'lookahead-service'),
    ]);

    const result = await service.listOwned('c1', query);

    expect(findOwnedPage).toHaveBeenCalledTimes(1);
    expect(findOwnedPage).toHaveBeenCalledWith('c1', {
      statuses: [BookingStatus.PENDING_DISPATCH, BookingStatus.ASSIGNED],
      order: 'asc',
      limit: query.limit,
    });
    expect(getServiceSummaries).toHaveBeenCalledTimes(1);
    expect(getServiceSummaries).toHaveBeenCalledWith([cleaning.id, repair.id]);
    expect(result.nextCursor).toBe('b3');
    expect(result.items.map(({ id, service }) => [id, service.id])).toEqual([
      ['b1', cleaning.id],
      ['b2', repair.id],
      ['b3', cleaning.id],
    ]);
    expect(result.items[0]?.address).toEqual({ label: 'Nhà', line1: '12 Nguyễn Du' });
    expect(result.items[2]?.address).toEqual({ label: null, line1: null });
  });

  // Trang rỗng kết thúc phân trang và không cần tra dịch vụ.
  it('returns an empty page without querying catalog', async () => {
    const { service, getServiceSummaries } = setup([]);
    await expect(service.listOwned('c1', query)).resolves.toEqual({ items: [], nextCursor: null });
    expect(getServiceSummaries).not.toHaveBeenCalled();
  });

  // Cursor ngoài phạm vi được trả cùng lỗi 400 và dừng trước bước đọc catalog (chống IDOR).
  it('rejects an invalid cursor without querying catalog', async () => {
    const { service, getServiceSummaries } = setup(null);
    await expect(service.listOwned('c1', { ...query, cursor: 'b1' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      status: HttpStatus.BAD_REQUEST,
    });
    expect(getServiceSummaries).not.toHaveBeenCalled();
  });
});

describe('BookingQueryService.getOwnedDetail technician', () => {
  const row = {
    id: 'b1',
    code: 'HC-1',
    customerId: 'c1',
    technicianId: 't1',
    serviceId: 's1',
    status: 'ASSIGNED',
    paymentStatus: 'UNPAID',
    scheduledStart: new Date('2026-12-12T08:00:00Z'),
    scheduledEnd: new Date('2026-12-12T09:00:00Z'),
    createdAt: new Date('2026-12-11T08:00:00Z'),
    addressSnapshot: { line1: '12 Nguyễn Du' },
    lat: 10,
    lng: 106,
    addOns: [],
    subtotal: 100000,
    platformFee: 15000,
    discount: 0,
    total: 115000,
    voucherCode: null,
    note: null,
  } as unknown as BookingDetailRow;
  const serviceSummary = { id: 's1', title: 'Vệ sinh', domain: 'CLEANING' as const };

  it('reads only the assigned technician name through the identity directory', async () => {
    const findOwnedDetail = jest.fn(async () => row);
    const getContact = jest.fn(async () => ({
      fullName: 'Anh Minh',
      email: 'private@example.com',
    }));
    const service = new BookingQueryService(
      { findOwnedDetail } as unknown as BookingRepository,
      { getServiceSummary: jest.fn(async () => serviceSummary) } as unknown as CatalogService,
      { getContact } as unknown as UserDirectoryService,
    );
    const result = await service.getOwnedDetail('b1', 'c1');
    expect(findOwnedDetail).toHaveBeenCalledWith('b1', 'c1');
    expect(getContact).toHaveBeenCalledWith('t1');
    expect(result.technician).toEqual({ id: 't1', name: 'Anh Minh' });
    expect(JSON.stringify(result)).not.toContain('private@example.com');
  });

  it('does not look up a technician while dispatch is pending', async () => {
    const getContact = jest.fn();
    const service = new BookingQueryService(
      {
        findOwnedDetail: jest.fn(async () => ({ ...row, technicianId: null })),
      } as unknown as BookingRepository,
      { getServiceSummary: jest.fn(async () => serviceSummary) } as unknown as CatalogService,
      { getContact } as unknown as UserDirectoryService,
    );
    await expect(service.getOwnedDetail('b1', 'c1')).resolves.toMatchObject({ technician: null });
    expect(getContact).not.toHaveBeenCalled();
  });

  it('does not look up a technician for a booking the customer cannot read', async () => {
    const getContact = jest.fn();
    const service = new BookingQueryService(
      { findOwnedDetail: jest.fn(async () => null) } as unknown as BookingRepository,
      {} as CatalogService,
      { getContact } as unknown as UserDirectoryService,
    );
    await expect(service.getOwnedDetail('b1', 'other')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(getContact).not.toHaveBeenCalled();
  });
});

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
    return { service: new BookingQueryService(repo, catalog, users), repo, calls };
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
    return new BookingQueryService(repo, catalog, users);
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
      service: new BookingQueryService(repo, catalog, users),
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
