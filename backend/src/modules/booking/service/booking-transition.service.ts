/**
 * Layer service (HC-18, PR #36): điểm vào DUY NHẤT để đổi trạng thái booking.
 * Controller/module khác (dispatch, payments, tracking...) gọi transition(); service gọi domain (assertTransition)
 * rồi repository, audit, outbox. Luồng một chiều: caller -> service -> domain/repository.
 */
import type { Booking } from '../../../generated/prisma/client';
import { HttpStatus, Injectable } from '@nestjs/common';
import { bookingStatusChangedSchema, type BookingStatus } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import {
  assertTransition,
  type TransitionActor,
  type TransitionContext,
} from '../domain/booking.state';
import { BookingRepository } from '../repository/booking.repository';

const MANUAL_ARRIVAL_WINDOW_MS = 24 * 60 * 60_000;
const MANUAL_ARRIVAL_LIMIT = 3;

@Injectable()
export class BookingTransitionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  // Cho phép caller truyền tx sẵn có (vd payments xác nhận tiền + hoàn tất booking cùng một transaction);
  // nếu không có thì tự mở transaction mới. Mọi thay đổi phía dưới nằm trong CÙNG một transaction: hoặc tất cả hoặc không gì cả.
  transition(
    bookingId: string,
    to: BookingStatus,
    actor: TransitionActor,
    ctx: TransitionContext,
    tx?: DbClient,
  ): Promise<Booking> {
    return tx
      ? this.apply(tx, bookingId, to, actor, ctx)
      : this.prisma.$transaction((client) => this.apply(client, bookingId, to, actor, ctx));
  }

  private async apply(
    tx: DbClient,
    bookingId: string,
    to: BookingStatus,
    actor: TransitionActor,
    ctx: TransitionContext,
  ): Promise<Booking> {
    const isManualArrival = to === 'ARRIVED' && actor.kind === 'TECHNICIAN';
    // Keep the lock order consistent with the technician workflow.
    if (isManualArrival) await this.bookings.lockById(bookingId, tx);
    // Bước 1: đọc booking hiện tại trong transaction (không tìm thấy -> 404).
    const booking = await this.bookings.findById(bookingId, tx);
    if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
    // Bước 2: nếu caller biết phiên bản mình đã thấy (expectedVersion) mà DB đã khác -> báo xung đột sớm, khỏi kiểm luật.
    if (ctx.expectedVersion !== undefined && ctx.expectedVersion !== booking.version)
      throw this.versionConflict();
    // Bước 3: kiểm luật nghiệp vụ bằng bảng trạng thái (domain). Ném lỗi thì transaction rollback, chưa ghi gì.
    assertTransition(booking, to, actor, ctx);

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

    if (to === 'CANCELLED' && ctx.cancelReasonCode === 'CUSTOMER_NO_SHOW') {
      const arrival = await this.bookings.findLatestArrival(bookingId, tx);
      if (arrival?.actorRole === 'TECHNICIAN' && !arrival.manualArrivalApprovedAt) {
        throw AppException.conflict(
          'BOOKING_GUARD_FAILED',
          'Quản trị viên phải duyệt báo đến thủ công trước khi xử lý khách vắng mặt',
        );
      }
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
    const updated = await this.bookings.updateStatusIfVersion(
      bookingId,
      booking.version,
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
      tx,
    );
    if (updated !== 1) throw this.versionConflict();

    // Bước 6: dựng payload sự kiện và parse bằng zod strict (hợp đồng trong packages/shared): sai dạng thì ném lỗi, không phát sự kiện rác.
    const payload = bookingStatusChangedSchema.parse({
      bookingId,
      from: booking.status,
      to,
      actorId: actor.id ?? null,
      actorRole: actor.kind,
      version: booking.version + 1,
      technicianId,
      customerId: booking.customerId,
      ...(to === 'CANCELLED' ? { reasonCode: ctx.cancelReasonCode } : {}),
    });
    // metadata dùng chung cho lịch sử và audit; ARRIVED do KTV tự báo được gắn cờ manualArrival để admin rà soát (TEC-2).
    const metadata = {
      ...payload,
      ...(to === 'ARRIVED' ? { manualArrival: actor.kind === 'TECHNICIAN' } : {}),
    };

    // Bước 7: lịch sử trạng thái (ai, từ đâu, đến đâu, lý do) cho màn hình timeline và tranh chấp.
    await this.bookings.addStatusHistory(
      {
        bookingId,
        from: booking.status,
        to,
        actorId: actor.id ?? null,
        actorRole: actor.kind,
        reason: ctx.reason?.trim() ?? ctx.cancelReasonCode,
        metadata,
      },
      tx,
    );

    // Bước 8: nhật ký kiểm toán (AuditService) cùng transaction. SYSTEM không có actorRole người dùng nên để null.
    await this.audit.record(
      {
        action: 'booking.status_changed',
        entityType: 'booking',
        entityId: bookingId,
        actorId: actor.id ?? null,
        actorRole: actor.kind === 'SYSTEM' ? null : actor.kind,
        metadata,
      },
      tx,
    );

    // Bước 9: OUTBOX pattern: ghi sự kiện vào bảng outbox trong cùng transaction; worker relay phát sau.
    // Nhờ vậy không bao giờ có trường hợp DB đã đổi mà sự kiện mất (hoặc ngược lại).
    await this.outbox.enqueue(tx, {
      type: 'booking.status_changed',
      aggregateType: 'booking',
      aggregateId: bookingId,
      payload,
    });

    // Trả booking mới nhất (đọc lại trong cùng transaction để thấy version + 1).
    return this.bookings.getById(bookingId, tx);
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
