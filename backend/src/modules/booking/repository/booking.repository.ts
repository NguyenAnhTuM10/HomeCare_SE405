import { EventEmitter } from 'node:events';
/**
 * Layer repository (HC-18, HC-33, HC-121): REPOSITORY pattern, nơi duy nhất của module booking chạm Prisma.
 * BookingCommandService (tạo), BookingQueryService (danh sách, chi tiết, lịch bận HC-31, thanh toán HC-36/HC-105) và
 * BookingTransitionService gọi vào đây. Có tx thì chạy trong transaction của caller để ghi đồng bộ với
 * lịch sử, audit và outbox; không có tx thì dùng client thường.
 * HC-118: BookingWarrantyService dùng khóa duy nhất của khiếu nại để ghi ca làm lại.
 * HC-118: truy vấn công việc của KTV đọc mã ca gốc trong module Booking.
 */
import { Injectable } from '@nestjs/common';
import type { BookingStatus, TechnicianJobsQuery, UserRole } from '@homecare/shared';
import { Prisma, type Booking } from '../../../generated/prisma/client';
import { TECHNICIAN_OCCUPYING_BOOKING_STATUSES, type ActorKind } from '../domain/booking.state';
import { realBookings } from './dispatch-query';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

const detailRelations = {
  review: { select: { stars: true, details: true, comment: true } },
  addOns: { orderBy: { addOnId: 'asc' } },
} as const satisfies Prisma.BookingInclude;
export type BookingDetailRow = Prisma.BookingGetPayload<{ include: typeof detailRelations }>;

// HC-105: ngữ cảnh thanh toán chỉ gồm giá đã chốt, trạng thái và hai bên của lịch.
export type BookingCashPaymentContext = Pick<
  Booking,
  'status' | 'paymentStatus' | 'total' | 'customerId'
>;
/** Chỗ trình bày: địa chỉ đầy đủ kèm tọa độ, ghi thẳng vào snapshot của đơn mẫu. */
export interface DemoPlace {
  label: string;
  line1: string;
  ward: string | null;
  district: string;
  city: string;
  lat: number;
  lng: number;
}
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

// HC-118, docs/specs/luong-nghiep-vu.md mục 5.8: cả offer và việc đã gán cần biết ca gốc.
const technicianJobFields = {
  id: true,
  code: true,
  status: true,
  scheduledStart: true,
  scheduledEnd: true,
  // Spec resale §9: cùng truy vấn lấy nhóm thật cho lời mời và lịch đã gán.
  service: { select: { title: true, domain: true } },
  addressSnapshot: true,
  parentBookingId: true,
  total: true,
} satisfies Prisma.BookingSelect;

type BookingPageCriteria = {
  statuses: readonly BookingStatus[];
  order: 'asc' | 'desc';
  limit: number;
  cursor?: string;
};

/** Spring: @Repository. Đường đi: mọi service của booking → đây → Prisma, trong giao dịch của service khi được truyền `tx`. */
@Injectable()
export class BookingRepository {
  liveAssignments() {
    return this.prisma.booking.findMany({
      where: { status: { in: ['EN_ROUTE', 'IN_PROGRESS'] }, technicianId: { not: null } },
      select: {
        id: true,
        code: true,
        status: true,
        technician: { select: { userId: true, user: { select: { fullName: true } } } },
      },
    });
  }

  async hasReview(bookingId: string, tx: DbClient): Promise<boolean> {
    return !!(await tx.bookingReview.findUnique({
      where: { bookingId },
      select: { bookingId: true },
    }));
  }

  createReview(data: Prisma.BookingReviewUncheckedCreateInput, tx: DbClient) {
    return tx.bookingReview.create({ data });
  }

  async averageTechnicianStars(technicianId: string, tx: DbClient): Promise<number | null> {
    const { _avg } = await tx.bookingReview.aggregate({
      where: { technicianId },
      _avg: { stars: true },
    });
    return _avg.stars;
  }

  findOwnedQuotePhotos(
    bookingId: string,
    quoteId: string,
    customerId: string,
    tx: DbClient = this.prisma,
  ) {
    return tx.repairQuote.findFirst({
      where: { id: quoteId, bookingId, booking: { customerId } },
      select: { photos: true },
    });
  }

  listQuotes(bookingId: string, tx: DbClient = this.prisma) {
    return tx.repairQuote.findMany({
      where: { bookingId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      omit: { decidedAt: true },
    });
  }

  createQuote(data: Prisma.RepairQuoteUncheckedCreateInput, tx: DbClient) {
    return tx.repairQuote.create({ data });
  }

  setQuoteDecision(quoteId: string, approved: boolean, decidedAt: Date, tx: DbClient) {
    return tx.repairQuote.update({ where: { id: quoteId }, data: { approved, decidedAt } });
  }

  async updateBookingForQuote(
    bookingId: string,
    adjustment: { amount: number; total: number } | null,
    tx: DbClient,
  ): Promise<void> {
    await tx.booking.update({
      where: { id: bookingId },
      data: {
        version: { increment: 1 },
        ...(adjustment
          ? { subtotal: { increment: adjustment.amount }, total: adjustment.total }
          : {}),
      },
    });
  }

  readonly decisions = new EventEmitter();
  latestQuote(bookingId: string, tx: DbClient = this.prisma) {
    return tx.repairQuote.findFirst({
      where: { bookingId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  // Spec resale §6.2: giữ báo giá đã duyệt kể cả khi khoản tiền đã được bỏ khi kiểm lại.
  findApprovedQuote(bookingId: string, tx: DbClient) {
    return tx.repairQuote.findFirst({
      where: { bookingId, approved: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, lines: true, amount: true, voidedAt: true, decidedAt: true },
    });
  }

  async voidQuote(id: string, voidedAt: Date, tx: DbClient): Promise<void> {
    await tx.repairQuote.update({ where: { id }, data: { voidedAt } });
  }

  async isQuotePending(bookingId: string, id: string): Promise<boolean> {
    return !!(await this.prisma.repairQuote.findFirst({
      where: { bookingId, id, approved: null },
      select: { id: true },
    }));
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

  // Đọc nhãn trạng thái từ DB để KTV lọc theo các giá trị đã được triển khai qua migration.
  technicianJobStatusLabels() {
    return this.prisma.$queryRaw<{ status: string }[]>`
      SELECT e.enumlabel AS status
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE t.typname = 'BookingStatus'
    `;
  }

  // HC-118: giữ cùng phạm vi hiển thị cho danh sách, chi tiết và vị trí phân trang.
  async findTechnicianJobs(
    technicianId: string,
    query: TechnicianJobsQuery,
    bookingStatuses: BookingStatus[],
    includeOffers: boolean,
    bookingId?: string,
  ) {
    const cursorDate = query.cursor
      ? await this.findTechnicianJobCursor(
          technicianId,
          query.cursor,
          query.status,
          bookingStatuses,
        )
      : null;
    if (query.cursor && !cursorDate) return null;
    const afterCursor = cursorDate
      ? {
          OR: [
            { scheduledStart: { gt: cursorDate.scheduledStart } },
            { scheduledStart: cursorDate.scheduledStart, id: { gt: query.cursor! } },
          ],
        }
      : {};
    const take = query.limit + 1;
    const now = new Date();

    const [offers, bookings] = await Promise.all([
      includeOffers
        ? this.prisma.dispatchOffer.findMany({
            where: {
              technicianId,
              bookingId,
              status: 'PENDING',
              expiresAt: { gt: now },
              booking: {
                status: 'PENDING_DISPATCH',
                ...(cursorDate ? afterCursor : {}),
              },
            },
            include: {
              booking: { select: technicianJobFields },
            },
            orderBy: [{ booking: { scheduledStart: 'asc' } }, { bookingId: 'asc' }],
            take,
          })
        : Promise.resolve([]),
      bookingStatuses.length
        ? this.prisma.booking.findMany({
            where: { id: bookingId, technicianId, status: { in: bookingStatuses }, ...afterCursor },
            select: {
              ...technicianJobFields,
              customer: { select: { fullName: true } },
              // Mốc hoàn tất quyết định còn được xem tên và địa chỉ khách hay không (24 giờ).
              ...(query.status === 'COMPLETED' || bookingId
                ? {
                    statusHistory: {
                      where: { to: 'COMPLETED' },
                      orderBy: { createdAt: 'desc' },
                      take: 1,
                      select: { createdAt: true },
                    },
                  }
                : {}),
            },
            orderBy: [{ scheduledStart: 'asc' }, { id: 'asc' }],
            take,
          })
        : Promise.resolve([]),
    ]);

    return { offers, bookings };
  }

  private findTechnicianJobCursor(
    technicianId: string,
    cursor: string,
    status: TechnicianJobsQuery['status'],
    bookingStatuses: BookingStatus[],
  ): Promise<{ scheduledStart: Date } | null> {
    const pendingOffer = {
      offers: {
        some: {
          technicianId,
          status: 'PENDING' as const,
          expiresAt: { gt: new Date() },
          booking: { status: 'PENDING_DISPATCH' as const },
        },
      },
    };
    const visibleToFilter =
      status === 'OFFERED'
        ? pendingOffer
        : status
          ? { technicianId, status: { in: bookingStatuses } }
          : { OR: [{ technicianId, status: { in: bookingStatuses } }, pendingOffer] };
    return this.prisma.booking.findFirst({
      where: { id: cursor, ...visibleToFilter },
      select: { scheduledStart: true },
    });
  }

  // Lưu giá add-on ngay khi đặt (mục 3, 5.1) để chi tiết vẫn đúng khi catalog đổi giá.
  create(data: Prisma.BookingUncheckedCreateInput, tx?: DbClient): Promise<BookingDetailRow> {
    return (tx ?? this.prisma).booking.create({ data, include: detailRelations });
  }

  // Tìm ca theo khiếu nại để trả lại cùng một ca khi xử lý lại quyết định REDO.
  findRedoByDispute(sourceDisputeId: string, tx: DbClient) {
    return tx.booking.findUnique({ where: { sourceDisputeId } });
  }

  // HC-118: ON CONFLICT DO NOTHING giữ transaction còn dùng được khi hai caller tranh khóa UNIQUE.
  // Caller đọc lại ca đã thắng để chỉ lần tạo thành công mới ghi lịch sử, audit và outbox.
  async insertRedo(data: Prisma.BookingCreateManyInput, tx: DbClient) {
    const [inserted] = await tx.booking.createManyAndReturn({ data, skipDuplicates: true });
    return inserted;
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

  countOwned(customerId: string, statuses: readonly BookingStatus[]): Promise<number> {
    return this.prisma.booking.count({
      where: { customerId, status: { in: [...statuses] } },
    });
  }

  findCustomerBookingRefs(
    customerId: string,
  ): Promise<Array<{ id: string; code: string; serviceId: string }>> {
    return this.prisma.booking.findMany({
      where: { customerId },
      select: { id: true, code: true, serviceId: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  // HC-129: dữ liệu KPI vận hành — đơn tạo trong khoảng, kèm mốc nhận ca/đến nơi và đánh giá.
  findAdminKpiRows(from: Date, to: Date) {
    return this.prisma.booking.findMany({
      where: { createdAt: { gte: from, lt: to } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        code: true,
        customerId: true,
        serviceId: true,
        status: true,
        parentBookingId: true,
        scheduledStart: true,
        createdAt: true,
        statusHistory: {
          where: { to: { in: ['ASSIGNED', 'ARRIVED'] } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { to: true, createdAt: true },
        },
        review: { select: { stars: true } },
      },
    });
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
        ...realBookings,
        scheduledStart: { lt: scheduledEnd },
        scheduledEnd: { gt: scheduledStart },
      },
      select: { technicianId: true },
      distinct: ['technicianId'],
    });

    // Prisma vẫn dùng kiểu nullable của cột; bộ lọc `in` chỉ khớp các ID được truyền vào.
    return rows.map(({ technicianId }) => technicianId).filter((id) => id !== null);
  }

  /** Dời các đơn mẫu (`HC-DEMO-`, do `pnpm db:demo` tạo) đang mở của đúng khách này. Đơn thật không bị đụng tới. */
  async moveDemoBookings(customerId: string, place: DemoPlace, tx: DbClient): Promise<number> {
    const { label, line1, ward, district, city, lat, lng } = place;
    const { count } = await tx.booking.updateMany({
      where: {
        customerId,
        code: { startsWith: 'HC-DEMO-' },
        status: { notIn: ['COMPLETED', 'CANCELLED'] },
      },
      data: { lat, lng, addressSnapshot: { label, line1, ward, district, city } },
    });
    return count;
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
      select: {
        status: true,
        paymentStatus: true,
        total: true,
        code: true,
        service: { select: { domain: true } },
      },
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
      select: {
        technicianId: true,
        subtotal: true,
        status: true,
        statusHistory: {
          where: { to: 'COMPLETED' },
          select: { createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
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
        code: true,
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

  /** Khách trả trước: chỉ đổi cờ đã trả, không tăng version. Nơi gọi phải đang giữ khóa dòng booking. */
  async markPaid(id: string, tx: DbClient): Promise<void> {
    await tx.booking.update({ where: { id }, data: { paymentStatus: 'PAID' } });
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

  // HC-79: lịch đã hoàn tất để recommendation gom bản đồ nhiệt theo khu vực/giờ cho admin.
  findCompletedDemandRows(
    since: Date,
    serviceId?: string,
  ): Promise<Array<{ serviceId: string; lat: number; lng: number; scheduledStart: Date }>> {
    return this.prisma.booking.findMany({
      where: {
        status: 'COMPLETED',
        scheduledStart: { gte: since },
        ...(serviceId ? { serviceId } : {}),
      },
      select: { serviceId: true, lat: true, lng: true, scheduledStart: true },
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
