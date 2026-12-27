/**
 * Layer service (HC-18, PR #36): điểm vào DUY NHẤT để đổi trạng thái booking.
 * Controller/module khác (dispatch, payments, tracking...) gọi transition(); service gọi domain (assertTransition)
 * rồi repository, audit, outbox. Luồng một chiều: caller -> service -> domain/repository.
 * HC-118: hoàn tất ca làm lại miễn phí trong giao dịch báo xong của KTV.
 */
import type { Booking, Prisma } from '../../../generated/prisma/client';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  bookingCancellationFeeAssessedSchema,
  bookingCancellationResultSchema,
  bookingRescheduledSchema,
  bookingRescheduleResultSchema,
  bookingStatusChangedSchema,
  type BookingCancellationResult,
  type BookingRescheduleResult,
  type BookingStatus,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { CatalogService } from '../../catalog';
import { CustomerDebtService } from '../../customer-debts';
import {
  cancellationFee,
  hasTwoHoursRemaining,
  hasWaitedForNoShow,
} from '../domain/booking-change.policy';
import { getBookingStart } from '../domain/booking-schedule.policy';
import {
  assertTransition,
  isFreeRedo,
  type TransitionActor,
  type TransitionContext,
} from '../domain/booking.state';
import { BookingRepository } from '../repository/booking.repository';

const MANUAL_ARRIVAL_WINDOW_MS = 24 * 60 * 60_000;
const MANUAL_ARRIVAL_LIMIT = 3;

type TechnicianContact = { id: string; createdAt: Date };

/** Spring: @Service. Đường đi: controller và các module khác → đây → domain/booking.state (luật) → BookingRepository. */
@Injectable()
export class BookingTransitionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly catalog: CatalogService,
    private readonly config: AppConfig,
    private readonly customerDebts: CustomerDebtService,
  ) {}

  /**
   * HC-50: gắn thiết bị vào lịch của đúng KTV được gán, ghi audit + outbox trong cùng transaction.
   * Trạng thái lịch (ARRIVED/IN_PROGRESS) do caller kiểm qua getWorkflowContext trước khi gọi.
   */
  async linkDeviceForTechnician(
    bookingId: string,
    technicianId: string,
    deviceId: string,
    tx: DbClient,
  ): Promise<void> {
    const linked = await this.bookings.linkDeviceForTechnician(
      bookingId,
      technicianId,
      deviceId,
      tx,
    );
    if (!linked) throw AppException.notFound('Không tìm thấy lịch đặt');
    await this.audit.record(
      {
        action: 'booking.device_linked',
        entityType: 'booking',
        entityId: bookingId,
        actorId: technicianId,
        actorRole: 'TECHNICIAN',
        metadata: { deviceId },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'booking.device_linked',
      aggregateType: 'booking',
      aggregateId: bookingId,
      payload: { bookingId, technicianId, deviceId },
    });
  }

  // Cho phép caller truyền tx sẵn có (vd payments xác nhận tiền + hoàn tất booking cùng một transaction);
  // nếu không có thì tự mở transaction mới. Mọi thay đổi phía dưới nằm trong CÙNG một transaction: hoặc tất cả hoặc không gì cả.
  async transition(
    bookingId: string,
    to: BookingStatus,
    actor: TransitionActor,
    ctx: TransitionContext,
    tx?: DbClient,
  ): Promise<Booking> {
    const apply = async (client: DbClient) => {
      const { booking } = await this.apply(client, bookingId, to, actor, ctx);
      // HC-118, mục 5.8: dùng lại bảng trạng thái và lịch sử/audit/outbox cho bước SYSTEM hoàn tất.
      // Cả hai bước phải commit cùng báo cáo KTV, để cổng thanh toán không thấy WORK_DONE của ca miễn phí.
      // Khách đã trả qua app từ trước cũng vậy: không còn gì để thu nên xong việc là xong lịch.
      const prepaid = booking.paymentStatus === 'PAID';
      if (to === 'WORK_DONE' && actor.kind === 'TECHNICIAN' && (prepaid || isFreeRedo(booking))) {
        const system = { kind: 'SYSTEM' } as const;
        const ctx = { paymentConfirmed: prepaid };
        return (await this.apply(client, bookingId, 'COMPLETED', system, ctx)).booking;
      }
      return booking;
    };
    return tx ? apply(tx) : this.prisma.$transaction(apply);
  }

  /**
   * Khách trả qua app khi việc chưa xong: chỉ đánh dấu đã trả, trạng thái lịch giữ nguyên. Không tăng `version` vì
   * lời mời thợ đang gắn với version hiện tại; tăng là lời mời đang chờ hỏng ngay.
   */
  markPrepaid(bookingId: string, tx: DbClient): Promise<void> {
    return this.bookings.markPaid(bookingId, tx);
  }

  cancelOwned(
    bookingId: string,
    customerId: string,
    reason?: string,
  ): Promise<BookingCancellationResult> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockOwnedBooking(bookingId, customerId, tx);
      const result = await this.apply(
        tx,
        bookingId,
        'CANCELLED',
        { kind: 'CUSTOMER', id: customerId },
        {
          cancelReasonCode: 'CUSTOMER_CHANGED_MIND',
          reason,
        },
      );
      return this.cancellationResult(result.booking, result.fee);
    });
  }

  async reportCustomerNoShow(
    bookingId: string,
    technicianId: string,
    contact: TechnicianContact | null,
    reason: string | undefined,
    tx: DbClient,
  ): Promise<BookingCancellationResult> {
    if (!(await this.bookings.lockAssignedById(bookingId, technicianId, tx))) {
      throw AppException.notFound('Không tìm thấy lịch đặt');
    }
    const result = await this.apply(
      tx,
      bookingId,
      'CANCELLED',
      { kind: 'TECHNICIAN', id: technicianId },
      { cancelReasonCode: 'CUSTOMER_NO_SHOW', reason: reason || undefined },
      contact,
    );
    return this.cancellationResult(result.booking, result.fee);
  }

  rescheduleOwned(
    bookingId: string,
    customerId: string,
    requestedStart: string,
  ): Promise<BookingRescheduleResult> {
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.lockOwnedBooking(bookingId, customerId, tx);
      const now = new Date();
      if (booking.status !== 'ASSIGNED' && booking.status !== 'PENDING_DISPATCH') {
        throw new AppException(
          'BOOKING_INVALID_TRANSITION',
          'Không thể đổi lịch ở trạng thái này',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (!hasTwoHoursRemaining(booking.scheduledStart, now)) {
        throw AppException.conflict(
          'BOOKING_GUARD_FAILED',
          'Chỉ được đổi lịch trước giờ hẹn ít nhất 2 giờ',
        );
      }
      const scheduledStart = getBookingStart(requestedStart, now, this.config.get('DEMO_TOOLS'));
      if (!scheduledStart) {
        throw new AppException(
          'BOOKING_TIME_INVALID',
          'Giờ đặt lịch phải cách hiện tại ít nhất 2 giờ và tối đa 30 ngày',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (scheduledStart.getTime() === booking.scheduledStart.getTime()) {
        return this.rescheduleResult(booking);
      }

      const durationMs = booking.scheduledEnd.getTime() - booking.scheduledStart.getTime();
      const scheduledEnd = new Date(scheduledStart.getTime() + durationMs);
      const schedule = { scheduledStart, scheduledEnd };
      const previousTechnicianId = booking.technicianId;
      const retainsAssignment =
        booking.status === 'ASSIGNED' &&
        previousTechnicianId !== null &&
        !(await this.isTechnicianBusy(booking.id, previousTechnicianId, schedule, tx));
      const status = retainsAssignment ? 'ASSIGNED' : 'PENDING_DISPATCH';
      const technicianId = retainsAssignment ? previousTechnicianId : null;
      const actor = { kind: 'CUSTOMER', id: customerId } as const;
      if (booking.status !== status) {
        assertTransition(booking, status, actor, { rescheduling: true }, now);
      }

      await this.updateIfVersion(tx, booking, { ...schedule, status, technicianId });
      await this.bookings.expirePendingOffers(bookingId, now, tx);
      const result = this.rescheduleResult({
        ...booking,
        ...schedule,
        status,
        version: booking.version + 1,
      });
      const payload = bookingRescheduledSchema.parse({
        ...result,
        customerId,
        serviceId: booking.serviceId,
        previousTechnicianId,
        technicianId,
        preferredTechnicianId: booking.preferredTechnicianId,
        previousScheduledStart: booking.scheduledStart.toISOString(),
        previousScheduledEnd: booking.scheduledEnd.toISOString(),
        redispatchRequired: status === 'PENDING_DISPATCH',
      });
      await this.recordChange(tx, booking, status, actor, 'booking.rescheduled', payload);
      if (booking.status !== status) {
        await this.enqueueStatusChanged(tx, booking, status, technicianId, actor, {});
      }
      return result;
    });
  }

  private async lockOwnedBooking(
    bookingId: string,
    customerId: string,
    tx: DbClient,
  ): Promise<Booking> {
    await this.bookings.lockOwnedById(bookingId, customerId, tx);
    const booking = await this.bookings.findOwnedById(bookingId, customerId, tx);
    if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
    return booking;
  }

  private cancellationResult(booking: Booking, fee: ReturnType<typeof cancellationFee>) {
    return bookingCancellationResultSchema.parse({
      bookingId: booking.id,
      status: booking.status,
      version: booking.version,
      cancellationFee: fee,
    });
  }

  private rescheduleResult(booking: Booking): BookingRescheduleResult {
    return bookingRescheduleResultSchema.parse({
      bookingId: booking.id,
      status: booking.status,
      version: booking.version,
      scheduledStart: booking.scheduledStart.toISOString(),
      scheduledEnd: booking.scheduledEnd.toISOString(),
    });
  }

  private async isTechnicianBusy(
    bookingId: string,
    technicianId: string,
    { scheduledStart, scheduledEnd }: Pick<Booking, 'scheduledStart' | 'scheduledEnd'>,
    tx: DbClient,
  ): Promise<boolean> {
    await this.bookings.lockTechnicianSchedule(technicianId, tx);
    const busy = await this.bookings.findTechnicianIdsWithOverlappingBookings(
      [technicianId],
      scheduledStart,
      scheduledEnd,
      tx,
      bookingId,
    );
    return busy.length > 0;
  }

  private async apply(
    tx: DbClient,
    bookingId: string,
    to: BookingStatus,
    actor: TransitionActor,
    ctx: TransitionContext,
    contact?: TechnicianContact | null,
  ) {
    const isManualArrival = to === 'ARRIVED' && actor.kind === 'TECHNICIAN';
    // Keep the lock order consistent with the technician workflow.
    if (
      to === 'IN_PROGRESS' ||
      to === 'WORK_DONE' ||
      isManualArrival ||
      to === 'CANCELLED' ||
      to === 'ASSIGNED'
    ) {
      await this.bookings.lockById(bookingId, tx);
    }
    // Bước 1: đọc booking hiện tại trong transaction (không tìm thấy -> 404).
    const booking = await this.bookings.findById(bookingId, tx);
    if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
    // Bước 2: nếu caller biết phiên bản mình đã thấy (expectedVersion) mà DB đã khác -> báo xung đột sớm, khỏi kiểm luật.
    if (ctx.expectedVersion !== undefined && ctx.expectedVersion !== booking.version)
      throw this.versionConflict();
    // Bước 3: kiểm luật nghiệp vụ bằng bảng trạng thái (domain). Ném lỗi thì transaction rollback, chưa ghi gì.
    const now = new Date();
    if (
      to === 'CANCELLED' &&
      ctx.cancelReasonCode === 'CUSTOMER_NO_SHOW' &&
      booking.status !== 'ARRIVED'
    ) {
      throw new AppException(
        'BOOKING_INVALID_TRANSITION',
        'Chỉ được báo khách vắng sau khi đã đến',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (to === 'IN_PROGRESS' || to === 'WORK_DONE') {
      if (actor.kind === 'TECHNICIAN' && actor.id !== booking.technicianId)
        throw AppException.forbidden();
      const service = await this.catalog.getServiceSummary(booking.serviceId, tx);
      // Spec resale §6.2: chỉ lượt kiểm định có báo giá sửa, và nó chỉ chặn bước báo xong.
      if (to === 'WORK_DONE' && service?.domain === 'INSPECTION') {
        const latest = await this.bookings.latestQuote(bookingId, tx);
        if (latest?.approved === null)
          throw AppException.conflict('BOOKING_GUARD_FAILED', 'Báo giá đang chờ khách duyệt');
      }
      ctx = { ...ctx, serviceDomain: service?.domain };
    }
    assertTransition(booking, to, actor, ctx, now);

    if (
      to === 'ASSIGNED' &&
      (await this.isTechnicianBusy(bookingId, ctx.technicianId!, booking, tx))
    ) {
      throw AppException.conflict('BOOKING_GUARD_FAILED', 'Kỹ thuật viên đã có lịch trùng giờ');
    }

    if (isManualArrival) {
      const technicianId = booking.technicianId!;
      // Serialize the quota across bookings and API replicas until the history row commits.
      await this.bookings.lockManualArrivalQuota(technicianId, tx);
      const since = new Date(Date.now() - MANUAL_ARRIVAL_WINDOW_MS);
      const count = await this.bookings.countManualArrivals(technicianId, since, tx);
      if (count >= MANUAL_ARRIVAL_LIMIT) {
        throw new AppException(
          'RATE_LIMITED',
          'Đã đạt giới hạn báo đến thủ công trong 24 giờ',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    let noShowEvidence:
      { arrivalId: string; contactMessageId: string; contactAt: string } | undefined;
    if (to === 'CANCELLED' && ctx.cancelReasonCode === 'CUSTOMER_NO_SHOW') {
      const arrival = await this.bookings.findLatestArrival(bookingId, tx);
      if (arrival?.actorRole === 'TECHNICIAN' && !arrival.manualArrivalApprovedAt) {
        throw AppException.conflict(
          'BOOKING_GUARD_FAILED',
          'Quản trị viên phải duyệt báo đến thủ công trước khi xử lý khách vắng mặt',
        );
      }
      if (
        actor.kind !== 'TECHNICIAN' ||
        !arrival ||
        !hasWaitedForNoShow(arrival.createdAt, now) ||
        !contact ||
        contact.createdAt < arrival.createdAt ||
        contact.createdAt > now
      ) {
        throw AppException.conflict(
          'BOOKING_GUARD_FAILED',
          'Cần chờ đủ 15 phút và nhắn khách qua ứng dụng sau khi đã đến',
        );
      }
      noShowEvidence = {
        arrivalId: arrival.id,
        contactMessageId: contact.id,
        contactAt: contact.createdAt.toISOString(),
      };
    }

    // Bước 4: tính KTV mới: nhận việc -> gán KTV từ ctx; bỏ việc -> gỡ KTV (null); còn lại giữ nguyên.
    const technicianId =
      to === 'ASSIGNED'
        ? ctx.technicianId!
        : to === 'PENDING_DISPATCH'
          ? null
          : booking.technicianId;
    // Bước 5: KHÓA LẠC QUAN: UPDATE ... WHERE id AND version = <version đã đọc>, rồi version + 1.
    // Hai request đồng thời cùng version thì chỉ một cái cập nhật được 1 dòng; cái kia count = 0 -> conflict.
    await this.updateIfVersion(tx, booking, {
      status: to,
      technicianId,
      // ADR-0009/PAY-6: đánh dấu đã thu khi hoàn tất qua thanh toán. Ca bảo hành HC-118 không thu tiền.
      ...(to === 'COMPLETED' && !isFreeRedo(booking) ? { paymentStatus: 'PAID' as const } : {}),
      // Hủy: lưu mã lý do (để tính phí hủy) và ghi chú tự do.
      ...(to === 'CANCELLED'
        ? { cancelReasonCode: ctx.cancelReasonCode, cancelReason: ctx.reason?.trim() }
        : {}),
    });

    const fee = cancellationFee(
      booking.status,
      booking.scheduledStart,
      actor.kind,
      ctx.cancelReasonCode ?? 'OTHER',
      technicianId !== null,
      // HC-118, mục 5.8: hủy ca miễn phí cũng không sinh nợ hay thu nhập từ phí hủy.
      to === 'CANCELLED' && !isFreeRedo(booking)
        ? this.config.get('BOOKING_LATE_CANCELLATION_FEE_VND')
        : 0,
      now,
    );
    if (to === 'CANCELLED') {
      await this.bookings.expirePendingOffers(bookingId, now, tx);
      if (
        booking.voucherCode &&
        (ctx.cancelReasonCode === 'NO_TECHNICIAN' ||
          ctx.cancelReasonCode === 'TECHNICIAN_UNAVAILABLE')
      ) {
        await this.catalog.releaseVoucher(booking.voucherCode, tx);
      }
      if (fee.amount > 0) {
        const payload = bookingCancellationFeeAssessedSchema.parse({
          bookingId,
          customerId: booking.customerId,
          technicianId,
          ...fee,
          reasonCode: ctx.cancelReasonCode,
          assessedAt: now.toISOString(),
        });
        // HC-106: phí hủy muộn thành nợ của khách ngay trong transaction hủy, gọi đồng bộ để không
        // có khe hở đặt lịch mới. Booking đã cập nhật ở trên nên khóa khách xin sau khóa booking.
        await this.customerDebts.assessCancellationFee(payload, tx);
        await this.outbox.enqueue(tx, {
          type: 'booking.cancellation_fee_assessed',
          aggregateType: 'booking',
          aggregateId: bookingId,
          payload,
        });
      }
    }

    const payload = await this.enqueueStatusChanged(tx, booking, to, technicianId, actor, ctx);
    const metadata = {
      ...payload,
      ...(to === 'ASSIGNED' && actor.kind === 'ADMIN' ? { reason: ctx.reason?.trim() } : {}),
      ...(to === 'ARRIVED' ? { manualArrival: actor.kind === 'TECHNICIAN' } : {}),
      ...(to === 'CANCELLED' ? { cancellationFee: fee } : {}),
      ...(to === 'CANCELLED' && booking.status === 'ARRIVED'
        ? { cancelledAfterArrival: true }
        : {}),
      ...noShowEvidence,
    };
    await this.recordChange(
      tx,
      booking,
      to,
      actor,
      'booking.status_changed',
      metadata,
      ctx.reason?.trim() ?? ctx.cancelReasonCode,
    );
    return { booking: await this.bookings.getById(bookingId, tx), fee };
  }

  private async updateIfVersion(
    tx: DbClient,
    booking: Booking,
    data: Parameters<BookingRepository['updateStatusIfVersion']>[2],
  ): Promise<void> {
    const updated = await this.bookings.updateStatusIfVersion(
      booking.id,
      booking.version,
      data,
      tx,
    );
    if (updated !== 1) throw this.versionConflict();
  }

  private async enqueueStatusChanged(
    tx: DbClient,
    booking: Booking,
    to: BookingStatus,
    technicianId: string | null,
    actor: TransitionActor,
    ctx: TransitionContext,
  ) {
    const payload = bookingStatusChangedSchema.parse({
      bookingId: booking.id,
      from: booking.status,
      to,
      actorId: actor.id ?? null,
      actorRole: actor.kind,
      version: booking.version + 1,
      technicianId,
      customerId: booking.customerId,
      ...(to === 'CANCELLED' ? { reasonCode: ctx.cancelReasonCode } : {}),
      // `booking` là bản đọc trước bước này: đã PAID sẵn nghĩa là khách trả từ khi việc chưa xong.
      ...((to === 'COMPLETED' || to === 'CANCELLED') && booking.paymentStatus === 'PAID'
        ? { prepaid: true as const }
        : {}),
    });
    await this.outbox.enqueue(tx, {
      type: 'booking.status_changed',
      aggregateType: 'booking',
      aggregateId: booking.id,
      payload,
    });
    return payload;
  }

  private async recordChange(
    tx: DbClient,
    booking: Booking,
    to: BookingStatus,
    actor: TransitionActor,
    action: 'booking.status_changed' | 'booking.rescheduled',
    metadata: Prisma.InputJsonObject,
    reason?: string,
  ): Promise<void> {
    await this.bookings.addStatusHistory(
      {
        bookingId: booking.id,
        from: booking.status,
        to,
        actorId: actor.id ?? null,
        actorRole: actor.kind,
        reason,
        metadata,
      },
      tx,
    );

    await this.audit.record(
      {
        action,
        entityType: 'booking',
        entityId: booking.id,
        actorId: actor.id ?? null,
        actorRole: actor.kind === 'SYSTEM' ? null : actor.kind,
        metadata,
      },
      tx,
    );

    if (action === 'booking.rescheduled') {
      await this.outbox.enqueue(tx, {
        type: action,
        aggregateType: 'booking',
        aggregateId: booking.id,
        payload: metadata,
      });
    }
  }

  listPendingManualArrivals() {
    return this.bookings.listPendingManualArrivals();
  }

  async approveManualArrival(bookingId: string, historyId: string, adminId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const updated = await this.bookings.approveManualArrival(bookingId, historyId, tx);
      if (updated.count !== 1) {
        throw AppException.notFound('Không tìm thấy báo đến thủ công đang chờ duyệt');
      }
      await this.audit.record(
        {
          action: 'booking.manual_arrival_approved',
          entityType: 'booking',
          entityId: bookingId,
          actorId: adminId,
          actorRole: 'ADMIN',
          metadata: { historyId },
        },
        tx,
      );
    });
  }

  // 409: dùng chung cho cả hai chỗ phát hiện xung đột (expectedVersion lệch, hoặc UPDATE có điều kiện trúng 0 dòng).
  private versionConflict() {
    return AppException.conflict(
      'BOOKING_VERSION_CONFLICT',
      'Lịch đặt đã thay đổi, vui lòng tải lại',
    );
  }
}
