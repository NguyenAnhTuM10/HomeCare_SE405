/**
 * Layer service (HC-102): xử lý báo giá tại chỗ của KTV và quyết định duyệt của khách.
 * HC-118: từ chối báo giá trên ca làm lại bảo hành để ca này luôn miễn phí.
 * Spec resale §6.2: kiểm định chỉ báo giá một lần, có hạn quyết định và đường hết hạn cho worker.
 */
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { StorageService } from '../../../infra/storage';
import {
  technicianReportPhotoContentTypeSchema,
  technicianReportPhotoMaxBytes,
} from '@homecare/shared';
import { Injectable } from '@nestjs/common';
import type { InspectionRepairCategory, RepairProposal } from '@homecare/shared';
import type { Booking, RepairQuote } from '../../../generated/prisma/client';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { CatalogService } from '../../catalog';
import { InspectionQuoteGate } from '../client/inspection-quote.gate';
import { isFreeRedo } from '../domain/booking.state';
import { isQuoteExpired, quoteSecondsLeft } from '../domain/quote-deadline';
import { priceRepair } from '../domain/repair-price';
import { BookingRepository } from '../repository/booking.repository';

function invalid() {
  return AppException.conflict('BOOKING_GUARD_FAILED', 'Không thể thay đổi báo giá này');
}

@Injectable()
export class RepairQuoteService {
  constructor(
    private readonly storage: StorageService,
    private readonly prisma: PrismaService,
    private readonly bookings: BookingRepository,
    private readonly catalog: CatalogService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly inspectionGate: InspectionQuoteGate,
  ) {}
  async upload(id: string, technicianId: string, bytes?: Buffer) {
    const booking = await this.bookings.findById(id);
    if (!booking || booking.technicianId !== technicianId)
      throw AppException.notFound('Không tìm thấy lịch đặt');
    if (!['ARRIVED', 'IN_PROGRESS'].includes(booking.status)) throw invalid();
    const service = await this.catalog.getServiceSummary(booking.serviceId);
    if (service.domain === 'INSPECTION') {
      // Spec resale §6.2: cùng điều kiện với báo giá. Xử lý ảnh và ghi kho nằm ngoài giao dịch để không giữ khóa
      // lịch lúc chờ mạng; `propose` kiểm lại toàn bộ điều kiện dưới khóa nên ảnh tải muộn chỉ là ảnh thừa.
      await this.prisma.$transaction(async (tx) => {
        if (!(await this.bookings.lockAssignedById(id, technicianId, tx)))
          throw AppException.notFound('Không tìm thấy lịch đặt');
        const current = await this.bookings.findById(id, tx);
        if (!current) throw AppException.notFound('Không tìm thấy lịch đặt');
        await this.requireInspectionCategory(current, tx);
      });
      return this.storePhoto(id, technicianId, bytes);
    }
    if (service.domain !== 'REPAIR') throw invalid();
    return this.storePhoto(id, technicianId, bytes);
  }

  private async storePhoto(id: string, technicianId: string, bytes?: Buffer) {
    if (!bytes?.length) throw invalid();
    let jpeg: Buffer;
    try {
      const image = sharp(bytes, { limitInputPixels: 24000000, failOn: 'warning' });
      const { format } = await image.metadata();
      if (!['jpeg', 'webp', 'png'].includes(format)) throw invalid();
      jpeg = await image
        .rotate()
        .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
        .jpeg()
        .toBuffer();
    } catch {
      throw AppException.conflict('BOOKING_GUARD_FAILED', 'Không thể mở ảnh tình trạng');
    }
    if (jpeg.length > technicianReportPhotoMaxBytes) throw invalid();
    const photoId = randomUUID();
    await this.storage.putOnce(
      'quotes/' + id + '/' + technicianId + '/' + photoId,
      'image/jpeg',
      jpeg,
    );
    return { photoId };
  }
  async photo(bookingId: string, customerId: string, quoteId: string, photoId: string) {
    const quote = await this.prisma.repairQuote.findFirst({
      where: { id: quoteId, bookingId, booking: { customerId } },
      select: { photos: true },
    });
    const key = quote?.photos.find((value) => value.endsWith('/' + photoId));
    if (!key) throw AppException.notFound('Không tìm thấy ảnh');
    return this.storage.read(key);
  }
  async list(bookingId: string, customerId: string) {
    const booking = await this.bookings.findOwnedById(bookingId, customerId);
    if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
    const quotes = await this.prisma.repairQuote.findMany({
      where: { bookingId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      omit: { decidedAt: true },
    });
    const inspection =
      quotes.length > 0 &&
      (await this.catalog.getServiceSummary(booking.serviceId)).domain === 'INSPECTION';
    const now = new Date();
    return quotes.map(({ voidedAt, ...quote }) => ({
      ...quote,
      // Spec resale §6.2: báo giá sửa chữa thường không có hạn, nên không thêm trường nào vào đó.
      ...(inspection && {
        voided: voidedAt !== null,
        ...(quote.approved === null && { expiresInSec: quoteSecondsLeft(quote.createdAt, now) }),
      }),
      photos: quote.photos.map((key) => key.slice(key.lastIndexOf('/') + 1)),
    }));
  }
  propose(id: string, technicianId: string, input: RepairProposal) {
    return this.prisma.$transaction(async (tx) => {
      if (!(await this.bookings.lockAssignedById(id, technicianId, tx)))
        throw AppException.notFound('Không tìm thấy lịch đặt');
      const booking = await this.bookings.findById(id, tx);
      if (!booking || !['ARRIVED', 'IN_PROGRESS'].includes(booking.status)) throw invalid();
      // HC-118, mục 5.8: từ chối báo giá tại chỗ để ca làm lại luôn miễn phí.
      if (isFreeRedo(booking)) {
        throw AppException.conflict(
          'BOOKING_REDO_QUOTE_NOT_ALLOWED',
          'Không thể tạo báo giá cho ca làm lại bảo hành',
        );
      }
      const domain = (await this.catalog.getServiceSummary(booking.serviceId, tx))?.domain;
      let category: InspectionRepairCategory | undefined;
      if (domain === 'INSPECTION') {
        category = await this.requireInspectionCategory(booking, tx);
      } else {
        if (domain !== 'REPAIR') throw invalid();
        const latest = await this.bookings.latestQuote(id, tx);
        if (latest?.approved === null || (booking.status === 'ARRIVED' && latest)) throw invalid();
      }
      const price = priceRepair(
        input.lines,
        await this.catalog.listRepairItems(tx, category),
        Math.max(booking.total, booking.subtotal),
      );
      const photos = input.photos.map((photo) => 'quotes/' + id + '/' + technicianId + '/' + photo);
      const objects = await Promise.all(photos.map((key) => this.storage.head(key)));
      if (
        objects.some(
          (obj) =>
            !obj ||
            obj.size <= 0 ||
            obj.size > technicianReportPhotoMaxBytes ||
            !technicianReportPhotoContentTypeSchema.safeParse(obj.contentType).success,
        )
      )
        throw invalid();
      const quote = await tx.repairQuote.create({
        data: {
          bookingId: id,
          note: input.note,
          photos,
          ...price,
          total: booking.total + price.amount,
          ...(category ? { createdAt: new Date() } : {}),
        },
      });
      return this.record(tx, booking, quote, technicianId);
    });
  }

  private async requireInspectionCategory(booking: Booking, tx: DbClient) {
    // Spec resale §6.2: một báo giá cho cả lượt, kể cả lần đầu đã bị từ chối.
    if (booking.status !== 'IN_PROGRESS' || (await this.bookings.latestQuote(booking.id, tx)))
      throw invalid();
    const eligibility = await this.inspectionGate.check(booking.id, tx);
    if (!eligibility) throw invalid();
    return eligibility.category;
  }

  async decide(id: string, customerId: string, quoteId: string, approved: boolean) {
    const result = await this.prisma.$transaction(async (tx) => {
      await this.bookings.lockOwnedById(id, customerId, tx);
      const booking = await this.bookings.findOwnedById(id, customerId, tx);
      if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
      const current = await this.bookings.latestQuote(id, tx);
      if (
        !current ||
        current.id !== quoteId ||
        current.approved !== null ||
        !['ARRIVED', 'IN_PROGRESS'].includes(booking.status) ||
        current.total !== booking.total + current.amount
      )
        throw invalid();
      const service = await this.catalog.getServiceSummary(booking.serviceId, tx);
      const decidedAt = new Date();
      // Spec resale §6.2: kiểm hạn sau khi khóa lịch để quyết định và job không thể chen nhau.
      if (
        service?.domain === 'INSPECTION' &&
        (booking.status !== 'IN_PROGRESS' || isQuoteExpired(current.createdAt, decidedAt))
      )
        throw invalid();
      const quote = await tx.repairQuote.update({
        where: { id: quoteId },
        data: { approved, decidedAt },
      });
      return this.record(tx, booking, quote, customerId);
    });
    this.bookings.decisions.emit(quoteId);
    return result;
  }

  // Spec resale §10: sự kiện đến trễ vẫn dùng hạn gốc của báo giá đang chờ.
  async getPendingQuoteSecondsLeft(bookingId: string, quoteId: string): Promise<number | null> {
    const quote = await this.bookings.latestQuote(bookingId);
    if (quote?.id !== quoteId || quote.approved !== null) return null;
    return quoteSecondsLeft(quote.createdAt, new Date());
  }

  async expirePending(bookingId: string, quoteId: string, now: Date): Promise<boolean> {
    const expired = await this.prisma.$transaction(async (tx) => {
      await this.bookings.lockById(bookingId, tx);
      const booking = await this.bookings.findById(bookingId, tx);
      if (!booking) return false;
      const current = await this.bookings.latestQuote(bookingId, tx);
      if (
        current?.id !== quoteId ||
        current.approved !== null ||
        !isQuoteExpired(current.createdAt, now) ||
        (await this.catalog.getServiceSummary(booking.serviceId, tx))?.domain !== 'INSPECTION'
      )
        return false;
      const quote = await tx.repairQuote.update({
        where: { id: quoteId },
        data: { approved: false, decidedAt: now },
      });
      await this.record(tx, booking, quote, null);
      return true;
    });
    // Chỉ đánh thức yêu cầu đang chờ khi toàn bộ quyết định đã commit.
    if (expired) this.bookings.decisions.emit(quoteId);
    return expired;
  }

  private async record(tx: DbClient, booking: Booking, quote: RepairQuote, actorId: string | null) {
    const pending = quote.approved === null;
    const action = pending ? 'booking.quote_proposed' : 'booking.quote_decided';
    const actorRole = actorId === null ? 'SYSTEM' : pending ? 'TECHNICIAN' : 'CUSTOMER';
    const metadata = {
      bookingId: booking.id,
      quoteId: quote.id,
      customerId: booking.customerId,
      technicianId: booking.technicianId,
      approved: quote.approved,
      amount: quote.amount,
      total: quote.total,
      ...(actorRole === 'SYSTEM' ? { actorRole } : {}),
    };
    await tx.booking.update({
      where: { id: booking.id },
      data: {
        version: { increment: 1 },
        ...(quote.approved ? { subtotal: { increment: quote.amount }, total: quote.total } : {}),
      },
    });
    await this.bookings.addStatusHistory(
      {
        bookingId: booking.id,
        from: booking.status,
        to: booking.status,
        actorId,
        actorRole,
        metadata,
      },
      tx,
    );
    await this.audit.record(
      {
        action,
        entityType: 'booking',
        entityId: booking.id,
        actorId,
        // Bảng audit chỉ chấp nhận vai trò người dùng; tác nhân SYSTEM nằm trong metadata.
        actorRole: actorRole === 'SYSTEM' ? null : actorRole,
        metadata,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: action,
      aggregateType: 'booking',
      aggregateId: booking.id,
      payload: metadata,
    });
    return { id: quote.id, approved: quote.approved, total: quote.total, amount: quote.amount };
  }
}
