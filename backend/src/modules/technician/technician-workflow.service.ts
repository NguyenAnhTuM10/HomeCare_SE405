import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  TechnicianJobActionResponse,
  TechnicianJobLocation,
  TechnicianJobReportRequest,
  TechnicianJobReportResponse,
  TechnicianJobTransition,
} from '@homecare/shared';
import {
  technicianJobActionResponseSchema,
  technicianJobReportResponseSchema,
} from '@homecare/shared';
import { Prisma } from '../../generated/prisma/client';
import type { BookingStatus } from '../../generated/prisma/enums';
import { AppException } from '../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../common/prisma/prisma.service';
import { BookingQueryService, BookingTransitionService } from '../booking';

const GPS_FRESHNESS_MS = 2 * 60_000;
const GEOFENCE_RADIUS_METERS = 100;
const EARTH_RADIUS_METERS = 6_371_000;

function distanceMeters(from: { lat: number; lng: number }, to: { lat: number; lng: number }) {
  const radians = Math.PI / 180;
  const latDelta = (to.lat - from.lat) * radians;
  const lngDelta = (to.lng - from.lng) * radians;
  const haversine =
    Math.sin(latDelta / 2) ** 2 +
    Math.cos(from.lat * radians) * Math.cos(to.lat * radians) * Math.sin(lngDelta / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

@Injectable()
export class TechnicianWorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingQuery: BookingQueryService,
    private readonly transitions: BookingTransitionService,
  ) {}

  async recordLocation(
    technicianId: string,
    bookingId: string,
    location: TechnicianJobLocation,
  ): Promise<TechnicianJobActionResponse> {
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.bookingQuery.getWorkflowContext(bookingId, tx);
      if (booking.technicianId !== technicianId) {
        throw AppException.notFound('Không tìm thấy công việc');
      }
      if (booking.status !== 'EN_ROUTE') {
        throw AppException.conflict(
          'BOOKING_INVALID_TRANSITION',
          'Chỉ có thể gửi vị trí khi đang trên đường',
        );
      }

      const now = new Date();
      const recordedAt = new Date(location.recordedAt);
      if (recordedAt > now || recordedAt.getTime() < now.getTime() - GPS_FRESHNESS_MS) {
        throw new AppException(
          'VALIDATION_FAILED',
          'Thời điểm GPS không hợp lệ',
          HttpStatus.BAD_REQUEST,
        );
      }
      const latest = await this.findRecentPing(tx, bookingId, technicianId, now);
      // Out-of-order uploads and retries cannot replace the latest fix or trigger arrival.
      if (latest && recordedAt <= latest.recordedAt) {
        return technicianJobActionResponseSchema.parse({
          bookingId,
          status: booking.status,
          version: booking.version,
        });
      }
      await tx.locationPing.create({
        data: { ...location, recordedAt, receivedAt: now, bookingId, technicianId },
      });

      if (
        location.accuracy !== null &&
        location.accuracy <= GEOFENCE_RADIUS_METERS &&
        distanceMeters(location, booking) <= GEOFENCE_RADIUS_METERS
      ) {
        const arrived = await this.transitions.transition(
          bookingId,
          'ARRIVED',
          { kind: 'SYSTEM' },
          {},
          tx,
        );
        return technicianJobActionResponseSchema.parse({
          bookingId,
          status: arrived.status,
          version: arrived.version,
        });
      }

      return technicianJobActionResponseSchema.parse({
        bookingId,
        status: booking.status,
        version: booking.version,
      });
    });
  }

  async transition(
    technicianId: string,
    bookingId: string,
    request: TechnicianJobTransition,
  ): Promise<TechnicianJobActionResponse> {
    return this.prisma.$transaction(async (tx) => {
      if (request.to === 'ASSIGNED') {
        const lockedProfile = await tx.$queryRaw<Array<{ user_id: string }>>`
          SELECT user_id FROM technician_profiles WHERE user_id = ${technicianId}::uuid FOR UPDATE
        `;
        if (!lockedProfile.length) {
          throw AppException.notFound(
            'Không tìm thấy hồ sơ kỹ thuật viên',
            'TECHNICIAN_PROFILE_MISSING',
          );
        }
      }
      const profile = await tx.technicianProfile.findUnique({
        where: { userId: technicianId },
        select: { dispatchSuspended: true },
      });
      if (!profile) {
        throw AppException.notFound(
          'Không tìm thấy hồ sơ kỹ thuật viên',
          'TECHNICIAN_PROFILE_MISSING',
        );
      }

      const booking = await this.bookingQuery.getWorkflowContext(bookingId, tx);

      if (request.to === 'ASSIGNED') {
        await this.acceptActiveTechnicianOffer(tx, bookingId, technicianId);
      }

      const manualArrival =
        request.to === 'ARRIVED' &&
        booking.status === 'EN_ROUTE' &&
        booking.technicianId === technicianId &&
        (await this.hasRecentWeakGps(tx, bookingId, technicianId));

      const ctx = {
        ...(request.to === 'ASSIGNED'
          ? { technicianId, dispatchSuspended: profile.dispatchSuspended }
          : {}),
        ...(manualArrival ? { manualArrival } : {}),
        ...(request.to === 'IN_PROGRESS'
          ? {
              serviceDomain: booking.serviceDomain,
              // Until HC-102 exposes a persisted quote decision, non-cleaning work fails closed.
              quoteDecided: booking.serviceDomain === 'CLEANING',
            }
          : {}),
        ...('reason' in request && request.reason ? { reason: request.reason } : {}),
        ...('cancelReasonCode' in request ? { cancelReasonCode: request.cancelReasonCode } : {}),
      };
      const updatedBooking = await this.transitions.transition(
        bookingId,
        request.to as BookingStatus,
        { kind: 'TECHNICIAN', id: technicianId },
        ctx,
        tx,
      );

      return technicianJobActionResponseSchema.parse({
        bookingId: updatedBooking.id,
        status: request.to,
        version: updatedBooking.version,
      });
    });
  }

  private async hasRecentWeakGps(tx: DbClient, bookingId: string, technicianId: string) {
    const now = new Date();
    const ping = await this.findRecentPing(tx, bookingId, technicianId, now);
    return (
      ping !== null &&
      !ping.flagged &&
      ping.recordedAt <= now &&
      ping.receivedAt <= now &&
      ping.accuracy !== null &&
      Number.isFinite(ping.accuracy) &&
      ping.accuracy > GEOFENCE_RADIUS_METERS
    );
  }

  private findRecentPing(tx: DbClient, bookingId: string, technicianId: string, now: Date) {
    const cutoff = new Date(now.getTime() - GPS_FRESHNESS_MS);
    return tx.locationPing.findFirst({
      where: { bookingId, technicianId, recordedAt: { gte: cutoff }, receivedAt: { gte: cutoff } },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      select: { accuracy: true, flagged: true, recordedAt: true, receivedAt: true },
    });
  }

  /** DispatchOffer acceptance is owned by the technician workflow, then booking state uses its public API. */
  private async acceptActiveTechnicianOffer(
    tx: DbClient,
    bookingId: string,
    technicianId: string,
  ): Promise<void> {
    const now = new Date();
    const offer = await tx.dispatchOffer.findFirst({
      where: { bookingId, technicianId, status: 'PENDING', expiresAt: { gt: now } },
      select: { id: true },
    });
    if (!offer) {
      throw AppException.conflict(
        'BOOKING_INVALID_TRANSITION',
        'Lời mời công việc đã hết hạn hoặc không còn khả dụng',
      );
    }
    const updated = await tx.dispatchOffer.updateMany({
      where: { id: offer.id, status: 'PENDING', expiresAt: { gt: now } },
      data: { status: 'ACCEPTED', respondedAt: now },
    });
    if (updated.count !== 1) {
      throw AppException.conflict('BOOKING_VERSION_CONFLICT', 'Lời mời đã được xử lý');
    }
    await tx.dispatchOffer.updateMany({
      where: { bookingId, id: { not: offer.id }, status: 'PENDING' },
      data: { status: 'EXPIRED', respondedAt: now },
    });
  }

  async submitReport(
    technicianId: string,
    bookingId: string,
    request: TechnicianJobReportRequest,
  ): Promise<TechnicianJobReportResponse> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const booking = await this.bookingQuery.getWorkflowContext(bookingId, tx);
        if (booking.technicianId !== technicianId) throw AppException.forbidden();

        const profile = await tx.technicianProfile.findUnique({
          where: { userId: technicianId },
          select: { userId: true },
        });
        if (!profile) {
          throw AppException.notFound(
            'Không tìm thấy hồ sơ kỹ thuật viên',
            'TECHNICIAN_PROFILE_MISSING',
          );
        }

        const prior = await tx.jobReport.findUnique({ where: { bookingId }, select: { id: true } });
        if (prior) this.reportExists();
        if (booking.status !== 'IN_PROGRESS') {
          throw new AppException(
            'BOOKING_INVALID_TRANSITION',
            'Chỉ có thể gửi báo cáo khi công việc đang thực hiện',
            HttpStatus.CONFLICT,
          );
        }

        const objectKeyPrefix = `technician-jobs/${technicianId}/${bookingId}/`;
        if (
          !request.beforePhotoKey.startsWith(objectKeyPrefix) ||
          !request.afterPhotoKey.startsWith(objectKeyPrefix)
        ) {
          throw new AppException(
            'VALIDATION_FAILED',
            'Ảnh phải thuộc đúng KTV và công việc này',
            HttpStatus.BAD_REQUEST,
          );
        }

        const report = await tx.jobReport.create({
          data: {
            bookingId,
            technicianId,
            beforePhotoKey: request.beforePhotoKey,
            afterPhotoKey: request.afterPhotoKey,
            note: request.note || null,
          },
        });

        const updatedBooking = await this.transitions.transition(
          bookingId,
          'WORK_DONE',
          { kind: 'TECHNICIAN', id: technicianId },
          { photosComplete: true, serviceDomain: booking.serviceDomain },
          tx,
        );

        return technicianJobReportResponseSchema.parse({
          bookingId,
          status: 'WORK_DONE',
          version: updatedBooking.version,
          beforePhotoKey: report.beforePhotoKey,
          afterPhotoKey: report.afterPhotoKey,
          note: report.note,
          createdAt: report.createdAt.toISOString(),
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        this.reportExists();
      }
      throw error;
    }
  }

  private reportExists(): never {
    throw AppException.conflict(
      'TECHNICIAN_REPORT_ALREADY_EXISTS',
      'Báo cáo hoàn thành cho công việc này đã được gửi',
    );
  }
}
