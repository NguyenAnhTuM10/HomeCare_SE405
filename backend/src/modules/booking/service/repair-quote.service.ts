/**
 * Layer service (HC-102): xử lý báo giá tại chỗ của KTV và quyết định duyệt của khách.
 * HC-118: từ chối báo giá trên ca làm lại bảo hành để ca này luôn miễn phí.
 */
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { StorageService } from '../../../infra/storage';
import {
  technicianReportPhotoContentTypeSchema,
  technicianReportPhotoMaxBytes,
} from '@homecare/shared';
import { Injectable } from '@nestjs/common';
import type { RepairProposal } from '@homecare/shared';
import type { Booking, RepairQuote } from '../../../generated/prisma/client';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { CatalogService } from '../../catalog';
import { isFreeRedo } from '../domain/booking.state';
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
  ) {}
  async upload(id: string, technicianId: string, bytes?: Buffer) {
    const booking = await this.bookings.findById(id);
    if (!booking || booking.technicianId !== technicianId)
      throw AppException.notFound('Không tìm thấy lịch đặt');
    if (
      !['ARRIVED', 'IN_PROGRESS'].includes(booking.status) ||
      (await this.catalog.getServiceSummary(booking.serviceId)).domain !== 'REPAIR'
    )
      throw invalid();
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
    if (!(await this.bookings.findOwnedById(bookingId, customerId)))
      throw AppException.notFound('Không tìm thấy lịch đặt');
    const quotes = await this.prisma.repairQuote.findMany({
      where: { bookingId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return quotes.map((quote) => ({
      ...quote,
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
      if ((await this.catalog.getServiceSummary(booking.serviceId, tx))?.domain !== 'REPAIR')
        throw invalid();
      const latest = await this.bookings.latestQuote(id, tx);
      if (latest?.approved === null || (booking.status === 'ARRIVED' && latest)) throw invalid();
      const price = priceRepair(
        input.lines,
        await this.catalog.listRepairItems(tx),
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
        },
      });
      return this.record(tx, booking, quote, technicianId);
    });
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
      const quote = await tx.repairQuote.update({ where: { id: quoteId }, data: { approved } });
      return this.record(tx, booking, quote, customerId);
    });
    this.bookings.decisions.emit(quoteId);
    return result;
  }
  private async record(tx: DbClient, booking: Booking, quote: RepairQuote, actorId: string) {
    const pending = quote.approved === null;
    const action = pending ? 'booking.quote_proposed' : 'booking.quote_decided';
    const actorRole = pending ? 'TECHNICIAN' : 'CUSTOMER';
    const metadata = {
      bookingId: booking.id,
      quoteId: quote.id,
      customerId: booking.customerId,
      technicianId: booking.technicianId,
      approved: quote.approved,
      amount: quote.amount,
      total: quote.total,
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
      { action, entityType: 'booking', entityId: booking.id, actorId, actorRole, metadata },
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
