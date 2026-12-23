/**
 * Layer service: chuẩn hóa ảnh tải lên và kiểm quyền xem (spec §6.5, §7).
 * Controller và service hồ sơ dùng chung kiểm tra khóa trước khi gọi kho ảnh.
 * Spring: @Service. Đường đi: controller hoặc service khác → đây → kho ảnh (StorageService); không ghi DB.
 */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ResalePhotoUpload } from '@homecare/shared';
import sharp from 'sharp';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { StorageService } from '../../../infra/storage';
import { BookingQueryService } from '../../booking';
import { photoIdOf, readItemSnapshot } from '../mapper/resale.mapper';
import { ResaleModerationRepository } from '../repository/resale-moderation.repository';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleAccessService } from './resale-access.service';

export const RESALE_MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const UUID_V4 = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const invalidPhoto = () =>
  new AppException('RESALE_PHOTO_INVALID', 'Ảnh máy không hợp lệ hoặc chưa được tải lên', 400);
const missingPhoto = () => AppException.notFound('Không tìm thấy ảnh');

export type InspectionPhotoScope =
  { kind: 'label'; bookingId: string } | { kind: 'recheck'; bookingId: string; quoteId: string };

function recheckPrefix(bookingId: string, quoteId: string) {
  return `resale/inspections/${bookingId}/recheck/${quoteId}`;
}

// §6.7: chỉ hoãn lỗi ảnh dự kiến để quyền và trạng thái dưới khóa được xét trước.
export function deferPhotoError(error: unknown): AppException {
  if (error instanceof AppException && error.code === 'RESALE_PHOTO_INVALID') return error;
  throw error;
}

type Viewer = { id: string; role: string };

@Injectable()
export class ResalePhotoService {
  constructor(
    private readonly storage: StorageService,
    private readonly resale: ResaleRepository,
    private readonly bookings: BookingQueryService,
    private readonly moderation: ResaleModerationRepository,
    private readonly prisma: PrismaService,
    private readonly access: ResaleAccessService,
  ) {}

  async uploadPhoto(sellerId: string, bytes?: Buffer): Promise<ResalePhotoUpload> {
    // §6.6: từ chối trước khi giải mã ảnh, nhả khóa trước khi xử lý và ghi kho.
    await this.prisma.$transaction((tx) => this.access.assertAllowed(sellerId, tx));
    return this.uploadJpeg(`resale/listings/${sellerId}`, bytes);
  }

  async uploadInspectionPhoto(
    scope: InspectionPhotoScope,
    bytes?: Buffer,
  ): Promise<ResalePhotoUpload> {
    const prefix =
      scope.kind === 'recheck'
        ? recheckPrefix(scope.bookingId, scope.quoteId)
        : `resale/inspections/${scope.bookingId}`;
    return this.uploadJpeg(prefix, bytes);
  }

  private async uploadJpeg(prefix: string, bytes?: Buffer): Promise<ResalePhotoUpload> {
    if (!bytes?.length || bytes.length > RESALE_MAX_PHOTO_BYTES) throw invalidPhoto();
    let jpeg: Buffer;
    // §6.5: giới hạn giải mã 4 MP, xoay theo EXIF rồi xuất JPEG để bỏ metadata riêng tư.
    try {
      const image = sharp(bytes, { limitInputPixels: 4_000_000, failOn: 'warning' });
      const { format } = await image.metadata();
      if (!['jpeg', 'png', 'webp'].includes(format)) throw invalidPhoto();
      jpeg = await image
        .rotate()
        .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
        .jpeg()
        .toBuffer();
    } catch {
      throw invalidPhoto();
    }
    const photoKey = `${prefix}/${randomUUID()}.jpg`;
    await this.storage.putOnce(photoKey, 'image/jpeg', jpeg);
    return { photoKey };
  }

  async assertPhotosUploaded(sellerId: string, keys: readonly string[]): Promise<void> {
    return this.assertUploaded(`resale/listings/${sellerId}`, keys);
  }

  async assertLabelPhotoUploaded(bookingId: string, key: string): Promise<void> {
    return this.assertUploaded(`resale/inspections/${bookingId}`, [key]);
  }

  async assertRecheckPhotosUploaded(
    bookingId: string,
    quoteId: string,
    keys: readonly string[],
  ): Promise<void> {
    return this.assertUploaded(recheckPrefix(bookingId, quoteId), keys);
  }

  private async assertUploaded(prefix: string, keys: readonly string[]): Promise<void> {
    // §6.5: xác minh đúng thư mục và tên server cấp trước khi hỏi kho về object.
    const pattern = new RegExp(`^${prefix}/${UUID_V4}\\.jpg$`);
    if (!keys.every((key) => pattern.test(key))) throw invalidPhoto();
    const objects = await Promise.all(keys.map((key) => this.storage.head(key)));
    if (
      objects.some(
        (object) =>
          !object ||
          object.size <= 0 ||
          object.size > RESALE_MAX_PHOTO_BYTES ||
          object.contentType !== 'image/jpeg',
      )
    )
      throw invalidPhoto();
  }

  async listingPhoto(viewer: Viewer, id: string, photoId: string): Promise<Buffer> {
    if (viewer.role === 'ADMIN') {
      return this.readPhoto((await this.resale.findListing(id))?.photoKeys ?? [], photoId);
    }
    if (viewer.role === 'TECHNICIAN') {
      // §6.5: chỉ KTV của lượt hiện tại được đọc ảnh thuộc cả tin và snapshot đã đặt.
      const row = await this.resale.findListing(id);
      const inspection = row?.currentInspection;
      if (!row || !inspection) throw missingPhoto();
      const booking = await this.bookings.getChatContext(inspection.bookingId);
      if (booking?.technicianId !== viewer.id) throw missingPhoto();
      const snapshot = new Set(readItemSnapshot(inspection).photoKeys);
      return this.readPhoto(
        row.photoKeys.filter((key) => snapshot.has(key)),
        photoId,
      );
    }
    // §6.5: giữ quyền ảnh hồ sơ của chủ tin, khách khác chỉ xem ảnh máy còn hiện trên chợ.
    const owned = await this.resale.findOwnedById(id, viewer.id);
    const row =
      owned ??
      (viewer.role === 'CUSTOMER' ? await this.resale.findMarketListing(id, new Date()) : null);
    return this.readPhoto(row?.photoKeys ?? [], photoId);
  }

  async inspectionPhoto(viewer: Viewer, bookingId: string, photoId: string): Promise<Buffer> {
    const inspection = await this.resale.findInspection(bookingId);
    if (!inspection) throw missingPhoto();
    if (viewer.role !== 'ADMIN' && viewer.id !== inspection.listing.sellerId) {
      // §6.5: quyền của KTV theo phân công hiện hành trong booking, không theo bản chụp cũ.
      const booking =
        viewer.role === 'TECHNICIAN' ? await this.bookings.getChatContext(bookingId) : null;
      if (booking?.technicianId !== viewer.id) throw missingPhoto();
    }
    // §6.2, §6.5: ảnh kiểm lại dùng cùng quyền đọc với ảnh nhãn của lượt kiểm định.
    const keys = [...readItemSnapshot(inspection).photoKeys, ...inspection.recheckPhotoKeys];
    if (inspection.labelPhotoKey) keys.push(inspection.labelPhotoKey);
    return this.readPhoto(keys, photoId);
  }

  async reportPhoto(viewer: Viewer, reportId: string, photoId: string): Promise<Buffer> {
    // §6.5–6.6: ảnh bằng chứng chỉ dành cho admin xử lý báo cáo.
    if (viewer.role !== 'ADMIN') throw AppException.forbidden('Bạn không có quyền xem ảnh báo cáo');
    const report = await this.moderation.findReport(reportId);
    return this.readPhoto(report?.photoKeys ?? [], photoId);
  }

  private async readPhoto(keys: readonly string[], photoId: string): Promise<Buffer> {
    // §7: khóa của ảnh ngoài hồ sơ trả 404 trước khi chạm kho, giống ảnh không tồn tại.
    const key = keys.find((candidate) => photoIdOf(candidate) === photoId.toLowerCase());
    if (!key) throw missingPhoto();
    return this.storage.read(key);
  }
}
