import { EventEmitter } from 'node:events';
/**
 * Layer repository (HC-18, HC-33, HC-121): REPOSITORY pattern, nơi duy nhất của module booking chạm Prisma.
 * BookingCommandService (tạo), BookingQueryService (danh sách, chi tiết, lịch bận HC-31, thanh toán HC-36/HC-105) và
 * BookingTransitionService gọi vào đây. Có tx thì chạy trong transaction của caller để ghi đồng bộ với
 * lịch sử, audit và outbox; không có tx thì dùng client thường.
 */
import { Injectable } from '@nestjs/common';
import type { BookingStatus, UserRole } from '@homecare/shared';
import { Prisma, type Booking } from '../../../generated/prisma/client';
import { TECHNICIAN_OCCUPYING_BOOKING_STATUSES, type ActorKind } from '../domain/booking.state';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

const detailRelations = {
  review: { select: { stars: true, comment: true } },
  addOns: { orderBy: { addOnId: 'asc' } },
} as const satisfies Prisma.BookingInclude;
export type BookingDetailRow = Prisma.BookingGetPayload<{ include: typeof detailRelations }>;

// HC-105: ngữ cảnh thanh toán chỉ gồm giá đã chốt, trạng thái và hai bên của lịch.
export type BookingCashPaymentContext = Pick<
  Booking,
  'status' | 'paymentStatus' | 'total' | 'customerId'
>;
const manualArrivalHistory = { from: 'EN_ROUTE', to: 'ARRIVED', actorRole: 'TECHNICIAN' } as const;

// Repository chỉ chọn trường cho thẻ lịch và serviceId để service tra tên qua catalog.
export type BookingListRow = Pick<
  Booking,
  | 'id'
  | 'code'
  | 'status'
  | 'paymentStatus'
  | 'serviceId'
  | 'scheduledStart'
  | 'scheduledEnd'
  | 'addressSnapshot'
  | 'total'
  | 'createdAt'
>;

type BookingPageCriteria = {
  statuses: readonly BookingStatus[];
  order: 'asc' | 'desc';
  limit: number;
  cursor?: string;
};

@Injectable()
export class BookingRepository {
  readonly decisions = new EventEmitter();
  latestQuote(bookingId: string, tx: DbClient) {
    return tx.repairQuote.findFirst({
      where: { bookingId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  constructor(private readonly prisma: PrismaService) {}
  findTracking(id: string, customerId: string) {
    return this.prisma.booking.findFirst({
      where: { id, customerId },
      select: {
        code: true,
        status: true,
        technicianId: true,
        lat: true,
        lng: true,
        statusHistory: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { to: true, createdAt: true },
        },
      },
    });
  }

  technicianOverview(technicianId: string, gte: Date, lt: Date) {
    const active = { technicianId, status: { in: [...TECHNICIAN_OCCUPYING_BOOKING_STATUSES] } };
    return this.prisma.$transaction(
      [
        this.prisma.booking.count({ where: active }),
        this.prisma.booking.count({ where: { technicianId, status: 'COMPLETED' } }),
        this.prisma.booking.findMany({
          where: { ...active, scheduledStart: { gte, lt } },
          select: { code: true, scheduledStart: true, serviceId: true },
          orderBy: [{ scheduledStart: 'asc' }, { id: 'asc' }],
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
  }

  // Lưu giá add-on ngay khi đặt (mục 3, 5.1) để chi tiết vẫn đúng khi catalog đổi giá.
  create(data: Prisma.BookingUncheckedCreateInput, tx?: DbClient): Promise<BookingDetailRow> {
    return (tx ?? this.prisma).booking.create({ data, include: detailRelations });
  }

  // Lọc id và chủ sở hữu ngay trong WHERE để hai trường hợp thiếu và không sở hữu đều trả 404 (chống IDOR).
  findOwnedDetail(id: string, customerId: string, tx?: DbClient): Promise<BookingDetailRow | null> {
    return (tx ?? this.prisma).booking.findUnique({
      where: { id, customerId },
      include: detailRelations,
    });
  }

  // Lọc quyền trong WHERE để chỉ đọc ID mẫu của lịch do khách sở hữu hoặc đã giao cho KTV.
  // Mặc định chặn: chỉ ADMIN được bỏ lọc chủ sở hữu; vai khác (kể cả vai thêm sau này) chỉ thấy lịch của mình.
  findChecklistForViewer(id: string, userId: string, role: UserRole) {
    const where: Prisma.BookingWhereUniqueInput =
      role === 'ADMIN'
        ? { id }
        : role === 'TECHNICIAN'
          ? { id, technicianId: userId }
          : { id, customerId: userId };
    return this.prisma.booking.findUnique({ where, select: { checklistTemplateId: true } });
  }

  async findOwnedPage(
    customerId: string,
    { statuses, order, limit, cursor }: BookingPageCriteria,
    tx?: DbClient,
  ): Promise<BookingListRow[] | null> {
    const tabStatuses = Prisma.join(
      statuses.map((status) => Prisma.sql`${status}::"BookingStatus"`),
    );
    const direction = order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const comparison = order === 'asc' ? Prisma.sql`>=` : Prisma.sql`<=`;

    // [QUAN TRỌNG] Tìm cursor theo đúng khách và tab (CLAUDE.md quy tắc 3, chống IDOR).
    // Keyset so cặp (giờ, id) thay vì dịch vị trí theo offset. ID giữ thứ tự khi trùng giờ hẹn.
    // Giải cursor và đọc trang trong cùng câu SQL để dùng chung snapshot kể cả khi lịch đang đổi tab.
    const fromCursor = cursor
      ? Prisma.sql`AND (booking.scheduled_start, booking.id) ${comparison} (
          SELECT anchor.scheduled_start, anchor.id
          FROM bookings AS anchor
          WHERE anchor.id = ${cursor}::uuid
            AND anchor.customer_id = ${customerId}::uuid
            AND anchor.status IN (${tabStatuses})
        )`
      : Prisma.empty;

    // [QUAN TRỌNG] WHERE luôn lọc customer_id, kể cả trang có cursor (CLAUDE.md quy tắc 3).
    // Đọc thêm một mục để biết còn trang sau. Nếu có cursor thì đọc kèm mốc ở đầu để xác nhận mốc hợp lệ.
    const rows = await (tx ?? this.prisma).$queryRaw<BookingListRow[]>`
      SELECT booking.id, booking.code, booking.status, booking.payment_status AS "paymentStatus",
             booking.service_id AS "serviceId", booking.scheduled_start AS "scheduledStart",
             booking.scheduled_end AS "scheduledEnd", booking.address_snapshot AS "addressSnapshot",
             booking.total, booking.created_at AS "createdAt"
      FROM bookings AS booking
      WHERE booking.customer_id = ${customerId}::uuid
        AND booking.status IN (${tabStatuses})
        ${fromCursor}
      ORDER BY booking.scheduled_start ${direction}, booking.id ${direction}
      LIMIT ${limit + 1 + (cursor ? 1 : 0)}
    `;

    // Cursor hợp lệ ở cuối tab vẫn có dòng mốc. Bỏ mốc để trang kế tiếp không lặp lại lịch.
    if (!cursor) return rows;
    return rows.length === 0 ? null : rows.slice(1);
  }

  // Đọc theo id, không lọc chủ sở hữu: chỉ dùng nội bộ (service/job hệ thống), KHÔNG dùng cho request của khách.
  findById(id: string, tx?: DbClient): Promise<Booking | null> {
    return (tx ?? this.prisma).booking.findUnique({ where: { id } });
  }

  findUncollectedById(id: string, technicianId: string, tx?: DbClient) {
    return (tx ?? this.prisma).booking.findFirst({
      where: { id, technicianId, status: 'WORK_DONE', paymentStatus: 'UNPAID' },
      select: {
        id: true,
        code: true,
        customerId: true,
        technicianId: true,
        total: true,
        statusHistory: {
          where: { to: 'WORK_DONE' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    });
  }

  listUncollectedForTechnician(technicianId: string, cutoff: Date) {
    return this.prisma.booking.findMany({
      where: {
        technicianId,
        status: 'WORK_DONE',
        paymentStatus: 'UNPAID',
        statusHistory: { some: { to: 'WORK_DONE', createdAt: { lte: cutoff } } },
      },
      select: {
        id: true,
        code: true,
        customerId: true,
        total: true,
        statusHistory: {
          where: { to: 'WORK_DONE' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  /** Returns null when the booking does not belong to the customer (IDOR guard). */
  // Điều kiện sở hữu nằm ngay trong WHERE (id + customerId). Booking của người khác trả null để controller
  // trả 404 chứ không phải 403: 403 sẽ lộ "id này có tồn tại", 404 thì kẻ dò id không phân biệt được (chống IDOR).
  findOwnedById(id: string, customerId: string, tx?: DbClient): Promise<Booking | null> {
    return (tx ?? this.prisma).booking.findFirst({ where: { id, customerId } });
  }

  async findTechnicianIdsWithOverlappingBookings(
    technicianIds: string[],
    scheduledStart: Date,
    scheduledEnd: Date,
    tx?: DbClient,
    excludingBookingId?: string,
  ): Promise<string[]> {
    // [QUAN TRỌNG] BKG-4: lọc lịch giữ chỗ theo khoảng nửa mở [bắt đầu, kết thúc).
    // Hai bất đẳng thức nghiêm ngặt cho phép đặt hai lịch nối tiếp tại cùng một mốc giờ.
    // Repository chỉ lấy ID phân biệt để bên gọi đếm mỗi KTV bận một lần.
    const rows = await (tx ?? this.prisma).booking.findMany({
      where: {
        ...(excludingBookingId ? { id: { not: excludingBookingId } } : {}),
        technicianId: { in: technicianIds },
        status: { in: [...TECHNICIAN_OCCUPYING_BOOKING_STATUSES] },
        scheduledStart: { lt: scheduledEnd },
        scheduledEnd: { gt: scheduledStart },
      },
      select: { technicianId: true },
      distinct: ['technicianId'],
    });

    // Prisma vẫn dùng kiểu nullable của cột; bộ lọc `in` chỉ khớp các ID được truyền vào.
    return rows.map(({ technicianId }) => technicianId).filter((id) => id !== null);
  }

  // Khóa bi quan (row lock) dòng booking tới hết transaction của caller: SELECT ... FOR UPDATE.
  // Dùng khi module khác (vd technician, HC-35) cần đọc ngữ cảnh rồi quyết định trong cùng transaction:
  // request song song trên cùng booking phải chờ, nên không ai đọc được trạng thái cũ giữa chừng.
  // Bắt buộc có tx: khóa ngoài transaction sẽ nhả ngay sau câu lệnh, vô nghĩa.
  async lockById(id: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM "bookings" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  // HC-36 khóa theo cả id lẫn khách để request không sở hữu không thể giữ khóa booking.
  async lockOwnedById(id: string, customerId: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`
      SELECT 1 FROM "bookings"
      WHERE "id" = ${id}::uuid AND "customer_id" = ${customerId}::uuid
      FOR UPDATE`;
  }

  async lockAssignedById(id: string, technicianId: string, tx: DbClient): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "bookings"
      WHERE "id" = ${id}::uuid AND "technician_id" = ${technicianId}::uuid
      FOR UPDATE
    `;
    return rows.length === 1;
  }

  async lockTechnicianSchedule(technicianId: string, tx: DbClient): Promise<void> {
    // Mọi lần gán hoặc dời lịch của cùng KTV kiểm tra trùng giờ sau khi lấy khóa này.
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(hashtextextended('technician-schedule:' || ${technicianId}::text, 0))::text
    `;
  }

  async expirePendingOffers(bookingId: string, now: Date, tx: DbClient): Promise<void> {
    await tx.dispatchOffer.updateMany({
      where: { bookingId, status: 'PENDING' },
      data: { status: 'EXPIRED', respondedAt: now },
    });
  }

  // PAY-7: chỉ chọn dữ liệu dùng để mở checkout; cùng bộ lọc dùng cho kiểm tra chủ giao dịch.
  findOwnedPaymentContext(id: string, customerId: string, tx?: DbClient) {
    return (tx ?? this.prisma).booking.findUnique({
      where: { id, customerId },
      select: { status: true, paymentStatus: true, total: true, code: true },
    });
  }

  // HC-105: lọc theo KTV đang được gán và đọc T mà không khóa hàng khi app poll.
  findTechnicianCollectionContext(id: string, technicianId: string, tx: DbClient) {
    return tx.booking.findUnique({
      where: { id, technicianId },
      select: { status: true, paymentStatus: true, total: true },
    });
  }

  // HC-57, luồng nghiệp vụ mục 3: subtotal là G đã chốt, chưa trừ voucher hoặc cộng phí sàn.
  findIncomeBookings(ids: string[], tx: DbClient) {
    return tx.booking.findMany({
      where: { id: { in: ids } },
      select: { id: true, code: true, subtotal: true },
    });
  }

  findEarningContext(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).booking.findUnique({
      where: { id },
      select: { technicianId: true, subtotal: true },
    });
  }

  // [QUAN TRỌNG] HC-105, CLAUDE.md quy tắc 3: lọc đúng KTV được gán ngay khi khóa.
  // Đọc và khóa trong cùng câu lệnh để không dùng một phân công vừa đổi mà chưa khóa.
  async lockCashPaymentContext(id: string, technicianId: string, tx: DbClient) {
    const [booking] = await tx.$queryRaw<BookingCashPaymentContext[]>`
      SELECT "status", "payment_status" AS "paymentStatus", "total",
             "customer_id" AS "customerId"
      FROM "bookings" WHERE "id" = ${id}::uuid AND "technician_id" = ${technicianId}::uuid
      FOR UPDATE`;
    return booking ?? null;
  }

  // Đọc gọn các field module khác cần để chuẩn bị chuyển trạng thái (HC-35), không trả cả dòng booking
  // (địa chỉ, giá… không phải việc của họ). `service.domain` đọc qua quan hệ Prisma tới bảng services của
  // catalog: cả booking và catalog đều thuộc gói 1. TODO: đổi sang CatalogService khi #37 đã merge.
  // HC-50: KTV chỉ được xem thiết bị của khách khi đang có job với khách đó.
  async hasActiveJobWithCustomer(technicianId: string, customerId: string): Promise<boolean> {
    const count = await this.prisma.booking.count({
      where: {
        technicianId,
        customerId,
        status: { in: ['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'WORK_DONE'] },
      },
    });
    return count > 0;
  }

  // HC-50: gắn thiết bị vào lịch đang làm của đúng KTV được gán.
  async linkDeviceForTechnician(
    bookingId: string,
    technicianId: string,
    deviceId: string,
    tx: DbClient,
  ): Promise<boolean> {
    const result = await tx.booking.updateMany({
      where: { id: bookingId, technicianId },
      data: { deviceId },
    });
    return result.count === 1;
  }

  findWorkflowContext(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).booking.findUnique({
      where: { id },
      select: {
        id: true,
        lat: true,
        lng: true,
        status: true,
        technicianId: true,
        customerId: true,
        version: true,
        scheduledStart: true,
        service: { select: { domain: true } },
      },
    });
  }

  // Đọc gọn các field chat khách–thợ cần (HC-45, gói 3): ai là khách, ai là thợ đang gán, trạng thái, và lần
  // chuyển sang COMPLETED/CANCELLED gần nhất để tính mốc chỉ đọc. Không lọc chủ sở hữu: support tự kiểm tra.
  findChatContext(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).booking.findUnique({
      where: { id },
      select: {
        customerId: true,
        technicianId: true,
        status: true,
        statusHistory: {
          where: { to: { in: ['COMPLETED', 'CANCELLED'] } },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    });
  }

  // HC-63 (gói 3): support cần biết lịch của ai, nhóm dịch vụ nào và lúc nào chuyển sang COMPLETED để xét cửa sổ khiếu nại
  // (24 giờ, hoặc 7 ngày bảo hành sửa chữa). Mốc lấy từ lịch sử chuyển trạng thái, lần COMPLETED gần nhất.
  findDisputeContext(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).booking.findUnique({
      where: { id },
      select: {
        id: true,
        customerId: true,
        technicianId: true,
        status: true,
        service: { select: { domain: true } },
        statusHistory: {
          where: { to: 'COMPLETED' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    });
  }

  // Như findById nhưng ném lỗi nếu không có; dùng sau khi đã chắc chắn tồn tại (đọc lại bản mới sau khi update).
  getById(id: string, tx?: DbClient): Promise<Booking> {
    return (tx ?? this.prisma).booking.findUniqueOrThrow({ where: { id } });
  }

  // Dùng updateMany (không phải update) vì WHERE có version không phải khóa duy nhất; updateMany trả count để
  // biết có thắng cuộc đua không. increment version trong cùng câu lệnh nên không có khoảng hở.
  /** Optimistic update: returns the number of rows updated (0 when the version moved on). */
  async updateStatusIfVersion(
    id: string,
    version: number,
    data: Prisma.BookingUncheckedUpdateManyInput,
    tx?: DbClient,
  ): Promise<number> {
    const result = await (tx ?? this.prisma).booking.updateMany({
      where: { id, version },
      data: { ...data, version: { increment: 1 } },
    });
    return result.count;
  }

  async lockManualArrivalQuota(technicianId: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(hashtextextended('manual-arrival:' || ${technicianId}::text, 0))::text
    `;
  }

  countManualArrivals(technicianId: string, since: Date, tx: DbClient) {
    return tx.bookingStatusHistory.count({
      where: { ...manualArrivalHistory, actorId: technicianId, createdAt: { gte: since } },
    });
  }

  findLatestArrival(bookingId: string, tx: DbClient) {
    return tx.bookingStatusHistory.findFirst({
      where: { bookingId, from: 'EN_ROUTE', to: 'ARRIVED' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { actorRole: true, manualArrivalApprovedAt: true, createdAt: true, id: true },
    });
  }

  listPendingManualArrivals() {
    return this.prisma.bookingStatusHistory.findMany({
      where: { ...manualArrivalHistory, manualArrivalApprovedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 50,
      select: { id: true, bookingId: true, actorId: true, createdAt: true },
    });
  }

  approveManualArrival(bookingId: string, historyId: string, tx: DbClient) {
    return tx.bookingStatusHistory.updateMany({
      where: {
        ...manualArrivalHistory,
        id: historyId,
        bookingId,
        manualArrivalApprovedAt: null,
      },
      data: { manualArrivalApprovedAt: new Date() },
    });
  }

  // HC-43: lịch sử dịch vụ đã hoàn tất của một khách, gom theo serviceId để recommendation giải thích
  // "bạn thường đặt dịch vụ này". Chỉ đọc tổng hợp, không lộ địa chỉ hay từng lần đặt.
  async findCompletedServiceCounts(
    customerId: string,
    since: Date,
    tx?: DbClient,
  ): Promise<Array<{ serviceId: string; count: number; lastAt: Date }>> {
    const rows = await (tx ?? this.prisma).booking.groupBy({
      by: ['serviceId'],
      where: { customerId, status: 'COMPLETED', scheduledStart: { gte: since } },
      _count: { _all: true },
      _max: { scheduledStart: true },
    });
    return rows.map((row) => ({
      serviceId: row.serviceId,
      count: row._count._all,
      lastAt: row._max.scheduledStart ?? since,
    }));
  }

  // HC-43: các lần đặt đã hoàn tất trong hộp giới hạn quanh vị trí khách. Recommendation tự gom
  // theo ô lưới (~1 km) trước khi dùng, nên dữ liệu phân tích không lưu toạ độ thô của khách.
  findCompletedAreaRows(
    bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number; since: Date },
    tx?: DbClient,
  ): Promise<Array<{ serviceId: string; lat: number; lng: number }>> {
    return (tx ?? this.prisma).booking.findMany({
      where: {
        status: 'COMPLETED',
        scheduledStart: { gte: bounds.since },
        lat: { gte: bounds.minLat, lte: bounds.maxLat },
        lng: { gte: bounds.minLng, lte: bounds.maxLng },
      },
      select: { serviceId: true, lat: true, lng: true },
    });
  }

  // Ghi mốc lịch sử cho tạo và đổi trạng thái. HC-33 dùng from = null cho mốc khởi tạo (mục 4).
  addStatusHistory(
    data: {
      bookingId: string;
      from: BookingStatus | null;
      to: BookingStatus;
      actorId: string | null;
      actorRole: ActorKind;
      reason?: string;
      metadata: Prisma.InputJsonValue;
    },
    tx?: DbClient,
  ) {
    return (tx ?? this.prisma).bookingStatusHistory.create({ data });
  }
}
