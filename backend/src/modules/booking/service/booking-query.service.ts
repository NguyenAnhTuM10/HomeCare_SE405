/**
 * Layer service (HC-18, HC-33): các use case ĐỌC booking, cho BookingController và module khác qua index.ts.
 * Tách khỏi BookingTransitionService (chỉ lo đổi trạng thái) và BookingCommandService (tạo) để mỗi service một việc.
 * Ai gọi: BookingController (danh sách và chi tiết của khách, HC-33); technician/dispatch (HC-35) đọc ngữ cảnh trước khi chuyển
 * trạng thái trong CÙNG transaction; support (HC-45: chat); technician availability (HC-31) đọc lịch bận của KTV.
 * HC-36/HC-105: payments đọc tổng, chính chủ và KTV được gán qua khóa dòng booking; HC-57 đọc G để ghi sổ.
 * HC-121: checklist của lịch cho khách chủ đơn, KTV được gán và admin.
 * Gọi xuống: BookingRepository và CatalogService (tên, nhóm dịch vụ cho thẻ lịch và màn chi tiết, mẫu checklist).
 * HC-118: KTV đọc danh sách, chi tiết và offer kèm ca gốc qua cổng Booking.
 */
import { hasWaitedForNoShow } from '../domain/booking-change.policy';
import { quoteSecondsLeft } from '../domain/quote-deadline';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  TAB_STATUSES,
  type BookingChecklistResponse,
  type BookingDetail,
  type BookingListResponse,
  type BookingStatus,
  type ListBookingsQuery,
  type ServiceDomain,
  type TechnicianJobsQuery,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { CatalogService } from '../../catalog';
import { UserDirectoryService, type AuthenticatedUser } from '../../identity';
import { toBookingDetail, toBookingListItem } from '../mapper/booking.mapper';
import {
  BookingRepository,
  type BookingCashPaymentContext,
} from '../repository/booking.repository';

/** What another module needs to prepare a booking transition — nothing more (no address, no prices). */
export interface BookingWorkflowContext {
  lat: number;
  lng: number;
  bookingId: string;
  /** Mã lịch khách nhìn thấy, ví dụ trong lịch sử ví. */
  code: string;
  status: BookingStatus;
  technicianId: string | null;
  customerId: string;
  version: number;
  scheduledStart: Date;
  serviceDomain: ServiceDomain;
}

/** What the booking chat (support module, HC-45) needs: who is in it and how far the booking has got. */
export interface BookingChatContext {
  customerId: string;
  /** User id of the assigned technician */
  technicianId: string | null;
  status: BookingStatus;
  /**
   * When the booking became COMPLETED or CANCELLED (booking_status_history). Null while it is still
   * running, or if an ended booking has no history row (written by hand): treat that as long ended.
   */
  endedAt: Date | null;
}

/** What the dispute flow (support module, HC-63) needs to judge a complaint: owner, status, domain and completion time. */
/** HC-129: một đơn trong khoảng báo cáo, đã tra tên dịch vụ/khách để module KPI không đọc bảng khác. */
export interface AdminKpiBookingFact {
  id: string;
  code: string;
  customerId: string;
  customerName: string;
  serviceId: string;
  serviceTitle: string;
  status: BookingStatus;
  parentBookingId: string | null;
  scheduledStart: Date;
  createdAt: Date;
  acceptSeconds: number | null;
  arrivedAt: Date | null;
  reviewStars: number | null;
}

export interface BookingDisputeContext {
  bookingId: string;
  status: BookingStatus;
  customerId: string;
  technicianId: string | null;
  serviceDomain: ServiceDomain;
  /** Lần chuyển sang COMPLETED gần nhất (booking_status_history); null nếu chưa COMPLETED hoặc thiếu dòng lịch sử. */
  completedAt: Date | null;
}

/** Spring: @Service. Đường đi: BookingController và các module khác → đây → BookingRepository để đọc lịch theo quyền. */
@Injectable()
export class BookingQueryService {
  liveAssignments() {
    return this.bookings.liveAssignments();
  }

  async onsite(
    id: string,
    repair: boolean,
    contactAt: Date | undefined,
    tx: DbClient,
    inspection = false,
  ) {
    const arrival = contactAt ? await this.bookings.findLatestArrival(id, tx) : null;
    const now = new Date();
    // Spec resale §9: kiểm định có thể có báo giá nhưng vẫn không dùng luồng REPAIR.
    const quote = repair || inspection ? await this.bookings.latestQuote(id, tx) : null;
    return {
      repair,
      quote: quote
        ? {
            id: quote.id,
            amount: quote.amount,
            approved: quote.approved,
            ...(inspection && quote.approved === null
              ? { expiresInSec: quoteSecondsLeft(quote.createdAt, now) }
              : {}),
          }
        : null,
      canReportNoShow: !!(
        arrival &&
        contactAt &&
        (arrival.actorRole !== 'TECHNICIAN' || arrival.manualArrivalApprovedAt) &&
        hasWaitedForNoShow(arrival.createdAt, now) &&
        contactAt >= arrival.createdAt &&
        contactAt <= now
      ),
    };
  }
  waitForDecision(id: string, inspectionBookingId?: string) {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        clearInterval(pollTimer);
        this.bookings.decisions.off(id, done);
        resolve();
      };
      const timer = setTimeout(done, 8000);
      // Job hết hạn chạy ở worker khác tiến trình. Kiểm tra DB khi chờ báo giá kiểm định.
      const pollTimer = inspectionBookingId
        ? setInterval(() => {
            void this.bookings.isQuotePending(inspectionBookingId, id).then((pending) => {
              if (!pending) done();
            }, done);
          }, 1000)
        : undefined;
      this.bookings.decisions.once(id, done);
    });
  }

  // Cấp nhãn trạng thái cho module KTV đối chiếu bộ lọc với enum hiện có trong DB.
  technicianJobStatusLabels() {
    return this.bookings.technicianJobStatusLabels();
  }

  // HC-118: giới hạn đọc ca làm lại theo quyền xem công việc của KTV.
  async technicianJobs(
    technicianId: string,
    query: TechnicianJobsQuery,
    statuses: BookingStatus[],
    includeOffers: boolean,
    bookingId?: string,
  ) {
    const jobs = await this.bookings.findTechnicianJobs(
      technicianId,
      query,
      statuses,
      includeOffers,
      bookingId,
    );
    if (!jobs) throw AppException.notFound('Không tìm thấy vị trí phân trang');
    return jobs;
  }

  async technicianOverview(technicianId: string) {
    // Vietnam local midnight, independent of the server timezone.
    const day = 86400000;
    const offset = 7 * 3600000;
    const start = Math.floor((Date.now() + offset) / day) * day - offset;
    const [assigned, completedJobs, rows] = await this.bookings.technicianOverview(
      technicianId,
      new Date(start),
      new Date(start + day),
    );
    const services = await this.catalog.getServiceSummaries([
      ...new Set(rows.map((row) => row.serviceId)),
    ]);
    const titles = new Map(services.map((s) => [s.id, s.title]));
    const today = rows.map((row) => {
      const serviceName = titles.get(row.serviceId);
      if (!serviceName) throw AppException.notFound('Không tìm thấy dịch vụ của lịch đặt');
      return { code: row.code, serviceName, scheduledStart: row.scheduledStart.toISOString() };
    });
    return { assigned, completedJobs, today };
  }

  /**
   * HC-129: dữ liệu KPI vận hành cho admin — chỉ đọc bảng booking và tra tên dịch vụ/khách qua
   * CatalogService/UserDirectoryService (quy tắc 1). Không lộ cấu trúc bảng ra module KPI.
   */
  async getAdminKpiBookingFacts(from: Date, to: Date): Promise<AdminKpiBookingFact[]> {
    const rows = await this.bookings.findAdminKpiRows(from, to);
    const serviceIds = [...new Set(rows.map((row) => row.serviceId))];
    const customerIds = [...new Set(rows.map((row) => row.customerId))];
    const [summaries, contacts] = await Promise.all([
      this.catalog.getServiceSummaries(serviceIds),
      Promise.all(customerIds.map((id) => this.users.getContact(id))),
    ]);
    const titleByService = new Map(summaries.map((summary) => [summary.id, summary.title]));
    const nameByCustomer = new Map(
      customerIds.map((id, index) => [id, contacts[index]?.fullName ?? 'Khách hàng']),
    );
    return rows.map((row) => {
      const assigned = row.statusHistory.find((entry) => entry.to === 'ASSIGNED');
      const arrived = row.statusHistory.find((entry) => entry.to === 'ARRIVED');
      return {
        id: row.id,
        code: row.code,
        customerId: row.customerId,
        customerName: nameByCustomer.get(row.customerId) ?? 'Khách hàng',
        serviceId: row.serviceId,
        serviceTitle: titleByService.get(row.serviceId) ?? 'Dịch vụ HomeCare',
        status: row.status,
        parentBookingId: row.parentBookingId,
        scheduledStart: row.scheduledStart,
        createdAt: row.createdAt,
        acceptSeconds: assigned
          ? Math.max(0, Math.round((assigned.createdAt.getTime() - row.createdAt.getTime()) / 1000))
          : null,
        arrivedAt: arrived?.createdAt ?? null,
        reviewStars: row.review?.stars ?? null,
      };
    });
  }

  constructor(
    private readonly bookings: BookingRepository,
    private readonly catalog: CatalogService,
    private readonly users: UserDirectoryService,
  ) {}

  async getCustomerTracking(id: string, customerId: string) {
    const row = await this.bookings.findTracking(id, customerId);
    if (!row) throw AppException.notFound('Không tìm thấy lịch đặt');
    return row;
  }

  async getChecklist(
    id: string,
    user: Pick<AuthenticatedUser, 'id' | 'role'>,
  ): Promise<BookingChecklistResponse> {
    // Cùng trả 404 khi thiếu lịch hoặc người gọi không có quyền để tránh lộ ID lịch (IDOR).
    const row = await this.bookings.findChecklistForViewer(id, user.id, user.role);
    if (!row) throw AppException.notFound('Không tìm thấy lịch đặt');

    // Dùng phiên bản đã chốt khi đặt; lịch cũ và dịch vụ chưa có mẫu trả checklist rỗng.
    if (row.checklistTemplateId === null) return { templateId: null, version: null, items: [] };
    return this.catalog.getChecklistTemplate(row.checklistTemplateId);
  }

  // [QUAN TRỌNG] PAY-7: lấy tổng từ booking đã chốt. Với tx của lệnh tạo, khóa dòng
  // thuộc khách đến khi commit để hai request cùng booking không cùng mở giao dịch.
  async getPaymentContext(bookingId: string, customerId: string, tx?: DbClient) {
    if (tx) await this.bookings.lockOwnedById(bookingId, customerId, tx);

    const row = await this.bookings.findOwnedPaymentContext(bookingId, customerId, tx);
    if (!row) throw AppException.notFound('Không tìm thấy lịch đặt');
    const { service, ...booking } = row;
    return { ...booking, serviceDomain: service.domain };
  }

  async getUncollectedContext(bookingId: string, technicianId: string, tx: DbClient) {
    await this.bookings.lockById(bookingId, tx);
    const booking = await this.bookings.findUncollectedById(bookingId, technicianId, tx);
    if (!booking) throw AppException.notFound('Không tìm thấy lịch chưa thu tiền');
    return {
      bookingId: booking.id,
      code: booking.code,
      customerId: booking.customerId,
      technicianId: booking.technicianId!,
      total: booking.total,
      workDoneAt: booking.statusHistory[0]?.createdAt ?? null,
    };
  }

  async listUncollectedForTechnician(technicianId: string, cutoff: Date) {
    const rows = await this.bookings.listUncollectedForTechnician(technicianId, cutoff);
    return rows
      .filter((row) => row.statusHistory[0])
      .map((row) => ({
        bookingId: row.id,
        code: row.code,
        total: row.total,
        workDoneAt: row.statusHistory[0]!.createdAt,
      }));
  }

  // HC-105: khóa lịch của đúng KTV để phân xử thu tiền cùng với các lượt mở cổng.
  async getCashPaymentContext(
    bookingId: string,
    technicianId: string,
    tx: DbClient,
  ): Promise<BookingCashPaymentContext> {
    const booking = await this.bookings.lockCashPaymentContext(bookingId, technicianId, tx);
    if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
    return booking;
  }

  // HC-105: trả cùng 404 cho lịch không tồn tại và lịch của KTV khác để tránh lộ IDOR.
  async getTechnicianCollectionContext(bookingId: string, technicianId: string, tx: DbClient) {
    const booking = await this.bookings.findTechnicianCollectionContext(
      bookingId,
      technicianId,
      tx,
    );
    if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
    return booking;
  }

  // HC-36: đọc chi tiết payment chỉ cần xác minh quyền, không cần lấy giá hoặc khóa booking.
  // Đang trong giao dịch thì phải truyền `tx`, để không chiếm thêm một kết nối.
  async isOwnedByCustomer(bookingId: string, customerId: string, tx?: DbClient): Promise<boolean> {
    return (await this.bookings.findOwnedPaymentContext(bookingId, customerId, tx)) !== null;
  }

  findIncomeBookings(ids: string[], tx: DbClient) {
    return this.bookings.findIncomeBookings(ids, tx);
  }

  // HC-57: worker nhận payment.succeeded đã commit và đọc G qua cổng công khai của booking (quy tắc 1).
  async getEarningContext(bookingId: string, tx?: DbClient) {
    const booking = await this.bookings.findEarningContext(bookingId, tx);
    if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
    return {
      technicianId: booking.technicianId,
      serviceAmount: booking.subtotal,
      status: booking.status,
      completedAt: booking.statusHistory[0]?.createdAt ?? null,
    };
  }

  /**
   * HC-43: tổng hợp lịch sử đã hoàn tất của khách cho recommendation. Chỉ trả số đếm theo dịch vụ,
   * không trả địa chỉ hay giá.
   */
  async getCustomerServiceHistory(
    customerId: string,
    days = 180,
  ): Promise<Array<{ serviceId: string; count: number; lastAt: Date }>> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    return this.bookings.findCompletedServiceCounts(customerId, since);
  }

  /**
   * HC-43: nhu cầu theo ô lưới quanh vị trí khách, gom từ các lần đặt đã hoàn tất.
   * Grid = làm tròn 2 chữ số thập phân (~1,1 km). Chỉ trả khóa ô + serviceId + số lượt.
   */
  async getAreaServiceDemand(
    lat: number,
    lng: number,
    options: { days?: number; gridPrecision?: number; radiusCells?: number } = {},
  ): Promise<Array<{ gridKey: string; serviceId: string; count: number }>> {
    const days = options.days ?? 60;
    const precision = options.gridPrecision ?? 2;
    const radiusCells = options.radiusCells ?? 1;
    const factor = 10 ** precision;
    const cell = 1 / factor;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const centerLat = Math.round(lat * factor) / factor;
    const centerLng = Math.round(lng * factor) / factor;
    const rows = await this.bookings.findCompletedAreaRows({
      minLat: centerLat - cell * (radiusCells + 0.5),
      maxLat: centerLat + cell * (radiusCells + 0.5),
      minLng: centerLng - cell * (radiusCells + 0.5),
      maxLng: centerLng + cell * (radiusCells + 0.5),
      since,
    });

    const counts = new Map<string, { serviceId: string; count: number }>();
    for (const row of rows) {
      const rowLat = Math.round(row.lat * factor) / factor;
      const rowLng = Math.round(row.lng * factor) / factor;
      if (
        Math.abs(rowLat - centerLat) > cell * radiusCells + 1e-9 ||
        Math.abs(rowLng - centerLng) > cell * radiusCells + 1e-9
      ) {
        continue;
      }
      const gridKey = `${rowLat.toFixed(precision)},${rowLng.toFixed(precision)}`;
      const key = `${gridKey}|${row.serviceId}`;
      const current = counts.get(key);
      if (current) current.count += 1;
      else counts.set(key, { serviceId: row.serviceId, count: 1 });
    }

    return [...counts.entries()].map(([key, value]) => ({
      gridKey: key.split('|')[0]!,
      serviceId: value.serviceId,
      count: value.count,
    }));
  }

  /** HC-98: số lịch sắp tới + tối đa `limit` thẻ gần nhất cho trang chủ khách hàng. */
  async getCustomerUpcomingOverview(
    customerId: string,
    limit = 4,
  ): Promise<{ total: number; items: BookingListResponse['items'] }> {
    const [total, list] = await Promise.all([
      this.bookings.countOwned(customerId, TAB_STATUSES.upcoming),
      this.listOwned(customerId, { tab: 'upcoming', limit }),
    ]);
    return { total, items: list.items };
  }

  /** HC-98: danh sách lịch của khách để payments lọc giao dịch gần đây theo chủ sở hữu. */
  async getCustomerPaymentBookings(
    customerId: string,
  ): Promise<Array<{ id: string; code: string; serviceId: string }>> {
    return this.bookings.findCustomerBookingRefs(customerId);
  }

  /** HC-79: các lịch đã hoàn tất trong `days` ngày gần nhất cho bản đồ nhiệt nhu cầu của admin. */
  async getCompletedDemandRows(
    days: number,
    serviceId?: string,
  ): Promise<Array<{ serviceId: string; lat: number; lng: number; scheduledStart: Date }>> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    return this.bookings.findCompletedDemandRows(since, serviceId);
  }

  async listOwned(customerId: string, query: ListBookingsQuery): Promise<BookingListResponse> {
    // Tab đang xử lý ưu tiên giờ hẹn sớm nhất; tab đã kết thúc ưu tiên lịch gần đây nhất.
    const order = query.tab === 'upcoming' || query.tab === 'active' ? 'asc' : 'desc';
    const rows = await this.bookings.findOwnedPage(customerId, {
      statuses: TAB_STATUSES[query.tab],
      order,
      limit: query.limit,
      cursor: query.cursor,
    });

    // Cursor không tồn tại, khác khách hoặc khác tab có cùng lỗi để không lộ sự tồn tại (chống IDOR).
    if (!rows) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        'Vị trí phân trang không hợp lệ',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (rows.length === 0) return { items: [], nextCursor: null };

    // Mục đọc dư chỉ dùng để biết còn trang. Tra catalog một lần cho các ID duy nhất sẽ trả (quy tắc 1).
    const page = rows.slice(0, query.limit);
    const serviceIds = [...new Set(page.map((row) => row.serviceId))];
    const summaries = await this.catalog.getServiceSummaries(serviceIds);
    const summaryById = new Map(summaries.map((summary) => [summary.id, summary]));
    const items = page.map((row) => {
      const summary = summaryById.get(row.serviceId);
      // Khóa ngoại bảo đảm có dịch vụ. Nếu dữ liệu đổi giữa hai lượt đọc, báo lỗi thay vì trả thiếu lịch.
      if (!summary) throw AppException.notFound('Không tìm thấy dịch vụ của lịch đặt');
      return toBookingListItem(row, summary);
    });

    return {
      items,
      nextCursor: rows.length > query.limit ? items[items.length - 1].id : null,
    };
  }

  // CLAUDE.md quy tắc 3: thiếu hoặc không sở hữu đều trả 404 để người khác không dò được id booking.
  async getOwnedDetail(id: string, customerId: string): Promise<BookingDetail> {
    const row = await this.bookings.findOwnedDetail(id, customerId);
    if (!row) throw AppException.notFound('Không tìm thấy lịch đặt');

    // CLAUDE.md quy tắc 1: đọc tên và nhóm dịch vụ qua catalog, kể cả khi dịch vụ đã tắt bán.
    const [service, contact] = await Promise.all([
      this.catalog.getServiceSummary(row.serviceId),
      row.technicianId ? this.users.getContact(row.technicianId) : Promise.resolve(null),
    ]);
    return toBookingDetail(
      row,
      service,
      row.technicianId && contact ? { id: row.technicianId, name: contact.fullName } : null,
    );
  }

  async findTechnicianIdsWithOverlappingBookings(
    technicianIds: string[],
    scheduledStart: Date,
    scheduledEnd: Date,
    tx?: DbClient,
  ): Promise<string[]> {
    // Khi HC-31 đã lọc hết ứng viên, trả ngay vì không có KTV nào cần kiểm lịch.
    if (technicianIds.length === 0) return [];

    // Kiểm tra khoảng giờ có độ dài dương ở service để Repository chỉ chịu trách nhiệm đọc DB.
    if (!(scheduledStart < scheduledEnd)) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        'Giờ kết thúc phải sau giờ bắt đầu',
        HttpStatus.BAD_REQUEST,
      );
    }

    // HC-31 gọi qua index.ts. BookingRepository giữ truy vấn của bảng booking trong module chủ
    // theo CLAUDE.md quy tắc 1, rồi service bảo đảm hợp đồng trả mỗi KTV bận đúng một lần.
    const overlappingTechnicianIds = await this.bookings.findTechnicianIdsWithOverlappingBookings(
      technicianIds,
      scheduledStart,
      scheduledEnd,
      tx,
    );
    return [...new Set(overlappingTechnicianIds)];
  }

  /** HC-50: KTV có lịch đang chạy với khách hàng này hay không. */
  hasActiveJobWithCustomer(technicianId: string, customerId: string): Promise<boolean> {
    return this.bookings.hasActiveJobWithCustomer(technicianId, customerId);
  }

  /**
   * Ngữ cảnh để module khác chuẩn bị chuyển trạng thái booking.
   * - `tx` bắt buộc: caller mở transaction, đọc ngữ cảnh, rồi gọi `transition(..., tx)` trong cùng transaction.
   * - `lock: true` (mặc định): khóa dòng booking (FOR UPDATE) tới hết transaction, để hai request song song
   *   (vd thợ bấm "Bắt đầu đi" hai lần) không cùng đọc trạng thái cũ. `transition` vẫn còn khóa lạc quan
   *   theo `version` làm lớp bảo vệ thứ hai.
   * - Không có booking -> 404. Kiểm tra quyền (đúng thợ được gán) là việc của caller + bảng luật trong domain.
   */
  async getWorkflowContext(
    bookingId: string,
    tx: DbClient,
    options: { lock?: boolean } = {},
  ): Promise<BookingWorkflowContext> {
    if (options.lock ?? true) await this.bookings.lockById(bookingId, tx);

    const row = await this.bookings.findWorkflowContext(bookingId, tx);
    if (!row) throw AppException.notFound('Không tìm thấy lịch đặt');

    // Trả object phẳng thay vì row Prisma: caller không phụ thuộc vào cấu trúc bảng của module booking.
    return {
      bookingId: row.id,
      code: row.code,
      lat: row.lat,
      lng: row.lng,
      status: row.status,
      technicianId: row.technicianId,
      customerId: row.customerId,
      version: row.version,
      scheduledStart: row.scheduledStart,
      serviceDomain: row.service.domain,
    };
  }

  /**
   * Ngữ cảnh cho chat khách–thợ (HC-45). Chỉ đọc, không khóa, không cần transaction.
   * Không có booking -> null (không ném 404): support tự trả 404 "không tìm thấy cuộc trò chuyện" cho mọi
   * trường hợp không được xem, để người ngoài không phân biệt được booking có tồn tại hay không.
   */
  async getChatContext(bookingId: string, tx?: DbClient): Promise<BookingChatContext | null> {
    const row = await this.bookings.findChatContext(bookingId, tx);
    if (!row) return null;

    return {
      customerId: row.customerId,
      technicianId: row.technicianId,
      status: row.status,
      // Như technician.service (TEC-4): thiếu dòng lịch sử thì null, phía gọi coi là đã hết hạn (an toàn theo hướng đóng).
      endedAt: row.statusHistory[0]?.createdAt ?? null,
    };
  }

  /**
   * Ngữ cảnh để support xét khiếu nại (HC-63). Chỉ đọc, không khóa. Không có booking -> 404.
   * Trả object phẳng thay vì row Prisma để support không phụ thuộc cấu trúc bảng của booking (quy tắc 1).
   * Kiểm chủ sở hữu và cửa sổ thời gian là việc của support; booking chỉ cung cấp dữ kiện.
   */
  async getDisputeContext(bookingId: string, tx?: DbClient): Promise<BookingDisputeContext> {
    const row = await this.bookings.findDisputeContext(bookingId, tx);
    if (!row) throw AppException.notFound('Không tìm thấy lịch đặt');
    return {
      bookingId: row.id,
      status: row.status,
      customerId: row.customerId,
      technicianId: row.technicianId,
      serviceDomain: row.service.domain,
      completedAt: row.statusHistory[0]?.createdAt ?? null,
    };
  }
}
