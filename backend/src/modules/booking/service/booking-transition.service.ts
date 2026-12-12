/**
 * Layer service (HC-18, PR #36): điểm vào DUY NHẤT để đổi trạng thái booking.
 * Controller/module khác (dispatch, payments, tracking...) gọi transition(); service gọi domain (assertTransition)
 * rồi repository, audit, outbox. Luồng một chiều: caller -> service -> domain/repository.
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
import {
  cancellationFee,
  hasTwoHoursRemaining,
  hasWaitedForNoShow,
} from '../domain/booking-change.policy';
import { getBookingSchedule } from '../domain/booking-schedule.policy';
import {
  assertTransition,
  type TransitionActor,
  type TransitionContext,
} from '../domain/booking.state';
import { BookingRepository } from '../repository/booking.repository';

const MANUAL_ARRIVAL_WINDOW_MS = 24 * 60 * 60_000;
const MANUAL_ARRIVAL_LIMIT = 3;
const MINUTE_MS = 60_000;

@Injectable()
export class BookingTransitionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly catalog: CatalogService,
    private readonly config: AppConfig,
  ) {}

  // Cho phép caller truyền tx sẵn có (vd payments xác nhận tiền + hoàn tất booking cùng một transaction);
  // nếu không có thì tự mở transaction mới. Mọi thay đổi phía dưới nằm trong CÙNG một transaction: hoặc tất cả hoặc không gì cả.
  async transition(
    bookingId: string,
    to: BookingStatus,
    actor: TransitionActor,
    ctx: TransitionContext,
    tx?: DbClient,
  ): Promise<Booking> {
    const apply = (client: DbClient) => this.apply(client, bookingId, to, actor, ctx);
    const { booking } = await (tx ? apply(tx) : this.prisma.$transaction(apply));
    return booking;
  }

  cancelOwned(bookingId: string, customerId: string, reason?: string): Promise<BookingCancellationResult> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockOwnedBooking(bookingId, customerId, tx);
      const result = await this.apply(tx, bookingId, 'CANCELLED', { kind: 'CUSTOMER', id: customerId }, {
        cancelReasonCode: 'CUSTOMER_CHANGED_MIND',
        reason,
      });
      return this.cancellationResult(result.booking, result.fee);
    });
  }

  reportCustomerNoShow(
    bookingId: string,
    technicianId: string,
    latestContactAt: Date | null,
    reason?: string,
  ): Promise<BookingCancellationResult> {
    return this.prisma.$transaction(async (tx) => {
      if (!(await this.bookings.lockAssignedById(bookingId, technicianId, tx))) {
        throw AppException.notFound('Không tìm thấy lịch đặt');
      }
      const result = await this.apply(
        tx,
        bookingId,
        'CANCELLED',
        { kind: 'TECHNICIAN', id: technicianId },
        { cancelReasonCode: 'CUSTOMER_NO_SHOW', reason },
        latestContactAt,
      );
      return this.cancellationResult(result.booking, result.fee);
    });
  }

  rescheduleOwned(
    bookingId: string,
    customerId: string,
    scheduledStart: string,
  ): Promise<BookingRescheduleResult> {
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.lockOwnedBooking(bookingId, customerId, tx);
      const now = new Date();
      if (booking.status !== 'ASSIGNED' && booking.status !== 'PENDING_DISPATCH') {
        throw new AppException('BOOKING_INVALID_TRANSITION', 'Không thể đổi lịch ở trạng thái này', HttpStatus.BAD_REQUEST);
      }
      if (!hasTwoHoursRemaining(booking.scheduledStart, now)) {
        throw AppException.conflict('BOOKING_GUARD_FAILED', 'Chỉ được đổi lịch trước giờ hẹn ít nhất 2 giờ');
      }
      const durationMin = (booking.scheduledEnd.getTime() - booking.scheduledStart.getTime()) / MINUTE_MS;
      const schedule = getBookingSchedule(scheduledStart, durationMin, now);
      if (!schedule) {
        throw new AppException('BOOKING_TIME_INVALID', 'Giờ đặt lịch phải cách hiện tại ít nhất 2 giờ và tối đa 30 ngày', HttpStatus.BAD_REQUEST);
      }
      if (schedule.scheduledStart.getTime() === booking.scheduledStart.getTime()) {
        return this.rescheduleResult(booking);
      }

      const previousTechnicianId = booking.technicianId;
      let status: BookingStatus = booking.status;
      let technicianId = previousTechnicianId;
      const actor = { kind: 'CUSTOMER', id: customerId } as const;
      if (previousTechnicianId && (await this.isTechnicianBusy(booking.id, previousTechnicianId, schedule, tx))) {
        status = 'PENDING_DISPATCH';
        technicianId = null;
        assertTransition(booking, status, actor, { rescheduling: true }, now);
      }

      await this.updateIfVersion(tx, booking, { ...schedule, status, technicianId });
      await this.bookings.expirePendingOffers(bookingId, now, tx);
      const result = this.rescheduleResult({ ...booking, ...schedule, status, version: booking.version + 1 });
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

  private async lockOwnedBooking(bookingId: string, customerId: string, tx: DbClient): Promise<Booking> {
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
      [technicianId], scheduledStart, scheduledEnd, tx, bookingId,
    );
    return busy.length > 0;
  }

  private async apply(
    tx: DbClient,
    bookingId: string,
    to: BookingStatus,
    actor: TransitionActor,
    ctx: TransitionContext,
    latestContactAt?: Date | null,
  ) {
    const isManualArrival = to === 'ARRIVED' && actor.kind === 'TECHNICIAN';
    // Keep the lock order consistent with the technician workflow.
    if (isManualArrival || to === 'CANCELLED' || to === 'ASSIGNED') {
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
    assertTransition(booking, to, actor, ctx, now);

    if (to === 'ASSIGNED' && (await this.isTechnicianBusy(bookingId, ctx.technicianId!, booking, tx))) {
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

    let arrivalId: string | undefined;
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
        !latestContactAt ||
        latestContactAt < arrival.createdAt ||
        latestContactAt > now
      ) {
        throw AppException.conflict(
          'BOOKING_GUARD_FAILED',
          'Cần chờ đủ 15 phút và nhắn khách qua ứng dụng sau khi đã đến',
        );
      }
      arrivalId = arrival.id;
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
    // Không cần khóa dòng (SELECT FOR UPDATE) nên không nghẽn; client tải lại rồi thử lại.
    await this.updateIfVersion(
      tx,
      booking,
      {
        status: to,
        technicianId,
        // Hoàn tất = đã thu tiền (luật mục 4/ADR-0009), nên paymentStatus chuyển PAID cùng lúc.
        ...(to === 'COMPLETED' ? { paymentStatus: 'PAID' as const } : {}),
        // Hủy: lưu mã lý do (để tính phí hủy) và ghi chú tự do.
        ...(to === 'CANCELLED'
          ? { cancelReasonCode: ctx.cancelReasonCode, cancelReason: ctx.reason?.trim() }
          : {}),
      },
    );

    const fee = cancellationFee(
      booking.status,
      booking.scheduledStart,
      actor.kind,
      ctx.cancelReasonCode ?? 'OTHER',
      technicianId !== null,
      to === 'CANCELLED' ? this.config.get('BOOKING_LATE_CANCELLATION_FEE_VND') : 0,
      now,
    );
    if (to === 'CANCELLED') {
      await this.bookings.expirePendingOffers(bookingId, now, tx);
      if (booking.voucherCode && (ctx.cancelReasonCode === 'NO_TECHNICIAN' || ctx.cancelReasonCode === 'TECHNICIAN_UNAVAILABLE')) {
        await this.catalog.releaseVoucher(booking.voucherCode, tx);
      }
      if (fee.amount > 0) {
        const payload = bookingCancellationFeeAssessedSchema.parse({
          bookingId, customerId: booking.customerId, technicianId, ...fee,
          reasonCode: ctx.cancelReasonCode,
          assessedAt: now.toISOString(),
        });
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
      ...(to === 'ARRIVED' ? { manualArrival: actor.kind === 'TECHNICIAN' } : {}),
      ...(to === 'CANCELLED' ? { cancellationFee: fee } : {}),
      ...(arrivalId ? { arrivalId, latestContactAt: latestContactAt!.toISOString() } : {}),
    };
    await this.recordChange(
      tx, booking, to, actor, 'booking.status_changed', metadata, ctx.reason?.trim() ?? ctx.cancelReasonCode,
    );
    return { booking: await this.bookings.getById(bookingId, tx), fee };
  }

  private async updateIfVersion(
    tx: DbClient,
    booking: Booking,
    data: Parameters<BookingRepository['updateStatusIfVersion']>[2],
  ): Promise<void> {
    const updated = await this.bookings.updateStatusIfVersion(booking.id, booking.version, data, tx);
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
