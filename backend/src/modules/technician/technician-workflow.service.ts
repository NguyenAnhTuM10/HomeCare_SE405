/**
 * Layer service của technician: xử lý thao tác công việc và báo cáo hoàn thành của KTV.
 * TechnicianController gọi service, BookingTransitionService quyết định trạng thái cuối.
 * HC-118: báo xong ca làm lại bảo hành thì trả COMPLETED thay vì WORK_DONE.
 */
import { TrackingService } from '../tracking';
import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type {
  BookingCancellationResult,
  TechnicianJobActionResponse,
  TechnicianJobLocation,
  TechnicianJobReportRequest,
  TechnicianJobReportResponse,
  TechnicianJobTransition,
  TechnicianReportPhotoRequest,
  TechnicianReportPhotoResponse,
  TechnicianReportPhotoUploadQuery,
} from '@homecare/shared';
import {
  maxArrivalAccuracyMeters,
  technicianJobActionResponseSchema,
  technicianJobReportResponseSchema,
  technicianReportPhotoContentTypeSchema,
  technicianReportPhotoMaxBytes,
  technicianReportPhotoResponseSchema,
} from '@homecare/shared';
import { StorageService } from '../../infra/storage';
import { Prisma } from '../../generated/prisma/client';
import type { BookingStatus } from '../../generated/prisma/enums';
import { AppException } from '../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../common/prisma/prisma.service';
import { BookingQueryService, BookingTransitionService } from '../booking';
import { ResaleInspectionService } from '../resale';
import { ChatContactService } from '../support';

const PHOTO_UPLOAD_TTL_MS = 5 * 60_000;
const REPORT_PHOTO_MAX_PIXELS = 24_000_000;
const PHOTO_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const PNG_END = Buffer.from('0000000049454e44ae426082', 'hex');

function detectPhotoContentType(bytes: Buffer): string | null {
  if (bytes.length < 16) return null;
  if (
    bytes.subarray(0, 8).equals(PNG_SIGNATURE) &&
    bytes.toString('ascii', 12, 16) === 'IHDR' &&
    bytes.subarray(-12).equals(PNG_END)
  ) {
    return 'image/png';
  }
  if (
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes.at(-2) === 0xff &&
    bytes.at(-1) === 0xd9
  ) {
    return 'image/jpeg';
  }
  if (
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.readUInt32LE(4) + 8 === bytes.length &&
    bytes.toString('ascii', 8, 12) === 'WEBP' &&
    ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16))
  ) {
    return 'image/webp';
  }
  return null;
}

function photoPrefix(technicianId: string, bookingId: string, version: number): string {
  return `technician-jobs/${technicianId}/${bookingId}/${version}/`;
}

function invalidPhotos(message: string): AppException {
  return new AppException('VALIDATION_FAILED', message, HttpStatus.BAD_REQUEST);
}

@Injectable()
export class TechnicianWorkflowService {
  private decodingReportPhoto = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingQuery: BookingQueryService,
    private readonly transitions: BookingTransitionService,
    private readonly storage: StorageService,
    private readonly contacts: ChatContactService,
    private readonly tracking: TrackingService,
    private readonly inspections: ResaleInspectionService,
  ) {}

  async onsite(technicianId: string, id: string, waiting?: string) {
    const read = () =>
      this.prisma.$transaction(async (tx) => {
        const job = await this.bookingQuery.getWorkflowContext(id, tx, { lock: false });
        if (job.technicianId !== technicianId)
          throw AppException.notFound('Không tìm thấy công việc');
        if (job.status !== 'ARRIVED' && job.status !== 'IN_PROGRESS')
          throw AppException.conflict('BOOKING_GUARD_FAILED', 'Trạng thái công việc đã thay đổi');
        const contact =
          job.status === 'ARRIVED'
            ? await this.contacts.latestTechnicianContact(id, technicianId, tx)
            : null;
        // Spec resale §9: trả báo giá kiểm định để KTV chờ quyết định như tại chỗ.
        return this.bookingQuery.onsite(
          id,
          job.serviceDomain === 'REPAIR',
          contact?.createdAt,
          tx,
          job.serviceDomain === 'INSPECTION',
        );
      });
    const state = await read();
    if (waiting && state.quote?.id === waiting && state.quote.approved === null) {
      if (state.repair) await this.bookingQuery.waitForDecision(waiting);
      else await this.bookingQuery.waitForDecision(waiting, id);
      return read();
    }
    return state;
  }
  async recordLocation(
    technicianId: string,
    bookingId: string,
    location: TechnicianJobLocation,
  ): Promise<TechnicianJobActionResponse> {
    return this.tracking.record(technicianId, bookingId, location);
  }

  reportCustomerNoShow(
    technicianId: string,
    bookingId: string,
    reason?: string,
  ): Promise<BookingCancellationResult> {
    const id = bookingId.toLowerCase();
    return this.prisma.$transaction(async (tx) => {
      const contact = await this.contacts.latestTechnicianContact(id, technicianId, tx);
      return this.transitions.reportCustomerNoShow(id, technicianId, contact, reason, tx);
    });
  }

  async transition(
    technicianId: string,
    bookingId: string,
    request: TechnicianJobTransition,
    progress?: { expectedScheduledStart: string },
  ): Promise<TechnicianJobActionResponse> {
    if (request.to === 'CANCELLED') {
      const result = await this.reportCustomerNoShow(technicianId, bookingId, request.reason);
      return { bookingId: result.bookingId, status: result.status, version: result.version };
    }

    return this.prisma.$transaction(async (tx) => {
      if (request.to === 'ASSIGNED') {
        // Giữ nhất quán với việc tạm ngưng nhận việc, đồng thời cho phép khóa khóa ngoại từ booking.
        const lockedProfile = await tx.$queryRaw<Array<{ user_id: string }>>`
          SELECT user_id FROM technician_profiles WHERE user_id = ${technicianId}::uuid FOR NO KEY UPDATE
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
        select: { dispatchSuspended: true, isOnline: true },
      });
      if (!profile) {
        throw AppException.notFound(
          'Không tìm thấy hồ sơ kỹ thuật viên',
          'TECHNICIAN_PROFILE_MISSING',
        );
      }

      if (request.to === 'ASSIGNED' && !profile.isOnline)
        throw AppException.forbidden('Hãy bật nhận việc trước khi nhận đề nghị.');
      const booking = await this.bookingQuery.getWorkflowContext(bookingId, tx);
      if (progress && booking.technicianId !== technicianId) {
        throw AppException.forbidden();
      }
      if (progress && booking.scheduledStart.toISOString() !== progress.expectedScheduledStart) {
        throw AppException.conflict(
          'BOOKING_VERSION_CONFLICT',
          'Lịch hẹn đã thay đổi. Vui lòng kiểm tra lại.',
        );
      }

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
            }
          : {}),
        ...('reason' in request && request.reason ? { reason: request.reason } : {}),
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
    const ping = await this.tracking.latest(tx, bookingId, technicianId, now);
    return (
      ping !== null &&
      !ping.flagged &&
      ping.recordedAt <= now &&
      ping.receivedAt <= now &&
      ping.accuracy !== null &&
      Number.isFinite(ping.accuracy) &&
      ping.accuracy > maxArrivalAccuracyMeters
    );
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

  async issueReportPhoto(
    technicianId: string,
    bookingId: string,
    { phase }: TechnicianReportPhotoRequest,
  ): Promise<TechnicianReportPhotoResponse> {
    return this.prisma.$transaction(async (tx) => {
      const version = await this.requireReportPhotoAccess(tx, technicianId, bookingId);
      const photoId = randomUUID();
      const objectKey = `${photoPrefix(technicianId, bookingId, version)}${phase}/${photoId}`;
      const expiresAt = Date.now() + PHOTO_UPLOAD_TTL_MS;
      const signature = this.storage.signUpload(objectKey, expiresAt);
      const query = new URLSearchParams({ phase, expiresAt: String(expiresAt), signature });
      return technicianReportPhotoResponseSchema.parse({
        objectKey,
        uploadUrl: `/technician/jobs/${bookingId}/report/photos/${photoId}?${query}`,
        expiresAt: new Date(expiresAt).toISOString(),
      });
    });
  }

  async uploadReportPhoto(
    technicianId: string,
    bookingId: string,
    photoId: string,
    { phase, expiresAt, signature }: TechnicianReportPhotoUploadQuery,
    file?: { buffer: Buffer },
  ): Promise<void> {
    const bytes = file?.buffer;
    if (bytes && bytes.length > technicianReportPhotoMaxBytes) {
      throw new AppException(
        'VALIDATION_FAILED',
        'Ảnh có dung lượng tối đa 5 MiB',
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }
    const contentType = bytes && detectPhotoContentType(bytes);
    if (!bytes || !contentType) {
      throw invalidPhotos('Chọn ảnh JPEG, PNG hoặc WebP có dung lượng tối đa 5 MiB');
    }
    const currentVersion = () =>
      this.requireReportPhotoAccess(this.prisma, technicianId, bookingId, false);
    const version = await currentVersion();
    const objectKey = `${photoPrefix(technicianId, bookingId, version)}${phase}/${photoId}`;
    this.storage.assertUploadSignature(objectKey, expiresAt, signature);
    if (this.decodingReportPhoto) {
      throw new AppException(
        'RATE_LIMITED',
        'Máy chủ đang kiểm tra ảnh khác. Vui lòng tải lại sau',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.decodingReportPhoto = true;
    try {
      // Raw output forces a complete decode; one channel bounds the output buffer.
      await sharp(bytes, {
        animated: true,
        failOn: 'warning',
        limitInputPixels: REPORT_PHOTO_MAX_PIXELS,
      })
        .extractChannel(0)
        .raw()
        .toBuffer();
    } catch {
      throw invalidPhotos('Không thể mở ảnh. Vui lòng chọn ảnh hợp lệ tối đa 24 megapixel');
    } finally {
      this.decodingReportPhoto = false;
    }

    // PUT cannot be atomic with Postgres. A write racing a transition is scoped to the old
    // booking version, so it cannot be attached to a later report.
    const assertCurrentVersion = async () => {
      if ((await currentVersion()) !== version) {
        throw AppException.conflict('BOOKING_VERSION_CONFLICT', 'Công việc đã thay đổi');
      }
    };
    await assertCurrentVersion();
    this.storage.assertUploadSignature(objectKey, expiresAt, signature);
    await this.storage.putOnce(objectKey, contentType, bytes);
    await assertCurrentVersion();
  }

  private async requireReportPhotoAccess(
    tx: DbClient,
    technicianId: string,
    bookingId: string,
    lock = true,
  ): Promise<number> {
    const booking = await this.bookingQuery.getWorkflowContext(bookingId, tx, { lock });
    if (booking.technicianId !== technicianId) throw AppException.forbidden();
    if (booking.status !== 'IN_PROGRESS') {
      throw AppException.conflict(
        'BOOKING_INVALID_TRANSITION',
        'Công việc chưa hoặc đã ngừng thực hiện',
      );
    }
    return booking.version;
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

        const prefix = photoPrefix(technicianId, bookingId, booking.version);
        const keys = { before: request.beforePhotoKey, after: request.afterPhotoKey };
        for (const [phase, key] of Object.entries(keys)) {
          const phasePrefix = `${prefix}${phase}/`;
          if (!key.startsWith(phasePrefix) || !PHOTO_ID.test(key.slice(phasePrefix.length))) {
            throw invalidPhotos('Ảnh phải thuộc đúng KTV, công việc và giai đoạn này');
          }
        }
        const objects = await Promise.all(Object.values(keys).map((key) => this.storage.head(key)));
        if (
          objects.some(
            (object) =>
              !object ||
              object.size <= 0 ||
              object.size > technicianReportPhotoMaxBytes ||
              !technicianReportPhotoContentTypeSchema.safeParse(object.contentType).success,
          )
        ) {
          throw invalidPhotos('Cần tải lên đầy đủ ảnh trước và ảnh sau');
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

        // Spec resale §6.1: dùng cùng khóa booking với lệnh nộp phiếu để xét điều kiện báo xong.
        const inspectionContext =
          booking.serviceDomain === 'INSPECTION'
            ? { inspectionReported: await this.inspections.hasReport(bookingId, tx) }
            : {};
        const updatedBooking = await this.transitions.transition(
          bookingId,
          'WORK_DONE',
          { kind: 'TECHNICIAN', id: technicianId },
          {
            checkedItems: request.checkedItems,
            photosComplete: true,
            serviceDomain: booking.serviceDomain,
            ...inspectionContext,
          },
          tx,
        );

        return technicianJobReportResponseSchema.parse({
          bookingId,
          // HC-118: trả trạng thái thực tế sau khi Booking áp dụng quy tắc bảo hành mục 5.8.
          status: updatedBooking.status,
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
