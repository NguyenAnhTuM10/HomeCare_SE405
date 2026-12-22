/**
 * Layer service (HC-63): luồng khiếu nại phía khách. Tải ảnh, mở khiếu nại, xem danh sách và chi tiết.
 * Luật: docs/specs/luong-nghiep-vu.md mục 5.8. Đọc ngữ cảnh booking qua BookingQueryService (quy tắc 1),
 * kiểm ảnh qua StorageService. Mọi truy vấn lọc theo chủ sở hữu; sai chủ trả 404 để không lộ id tồn tại (IDOR).
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import sharp from 'sharp';
import {
  ErrorCode,
  type CreateDisputeInput,
  type Dispute,
  type DisputeDetail,
  type DisputeList,
  type DisputeListQuery,
  type DisputePhotoUpload,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { Prisma } from '../../../generated/prisma/client';
import { StorageService } from '../../../infra/storage';
import { BookingQueryService } from '../../booking';
import { assertCanOpenDispute } from '../domain/dispute-window.policy';
import { uuidV7 } from '../domain/uuid-v7';
import { findPhotoKey, toDispute, toDisputeDetail } from '../mapper/dispute.mapper';
import { DisputeRepository } from '../repository/dispute.repository';
import { DisputeOpenerService } from './dispute-opener.service';

const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
// Chỉ nhận ảnh thật: object tải lên là HTML hay file khác thì không dùng làm bằng chứng.
const PHOTO_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const photoMissing = () =>
  new AppException(
    ErrorCode.DISPUTE_PHOTO_MISSING,
    'Ảnh bằng chứng không hợp lệ hoặc chưa được tải lên',
    HttpStatus.BAD_REQUEST,
  );

const alreadyOpen = () =>
  AppException.conflict(
    ErrorCode.DISPUTE_ALREADY_OPEN,
    'Lịch đặt này đã có khiếu nại đang được xử lý',
  );

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

@Injectable()
export class DisputeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly disputes: DisputeRepository,
    private readonly opener: DisputeOpenerService,
    private readonly bookings: BookingQueryService,
    private readonly storage: StorageService,
  ) {}

  // Khóa object do server đặt theo id khách (không nhận tên từ client), nên tiền tố `disputes/<customerId>/`
  // là bằng chứng ảnh thuộc về khách này. Ảnh đi qua API (HC-115) vì điện thoại ngoài mạng không tới được
  // MinIO; xử lý giống ảnh báo giá: xoay theo EXIF, thu về tối đa 1920px và lưu JPEG.
  // Giới hạn 4 MP (app gửi tối đa 1600x1600) vì khách nào cũng gọi được: giải mã vài ảnh lớn cùng lúc là hết RAM.
  async uploadPhoto(customerId: string, bytes?: Buffer): Promise<DisputePhotoUpload> {
    if (!bytes?.length) throw photoMissing();
    let jpeg: Buffer;
    try {
      const image = sharp(bytes, { limitInputPixels: 4_000_000, failOn: 'warning' });
      const { format } = await image.metadata();
      if (!['jpeg', 'webp', 'png'].includes(format)) throw photoMissing();
      jpeg = await image
        .rotate()
        .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
        .jpeg()
        .toBuffer();
    } catch {
      throw photoMissing();
    }
    const photoKey = `disputes/${customerId}/${uuidV7()}.jpg`;
    await this.storage.putOnce(photoKey, 'image/jpeg', jpeg);
    return { photoKey };
  }

  async open(customerId: string, input: CreateDisputeInput): Promise<Dispute> {
    // 1. Ngữ cảnh booking do booking cung cấp. Lịch của người khác trả 404 giống lịch không tồn tại (không dò được id).
    const booking = await this.bookings.getDisputeContext(input.bookingId.toLowerCase());
    if (booking.customerId !== customerId) {
      throw AppException.notFound('Không tìm thấy lịch đặt');
    }
    // 2. Trạng thái COMPLETED và cửa sổ 24 giờ / 7 ngày bảo hành: luật thuần trong domain (mục 5.8).
    assertCanOpenDispute({
      status: booking.status,
      serviceDomain: booking.serviceDomain,
      completedAt: booking.completedAt,
      kind: input.kind,
      now: new Date(),
    });
    // 3. Kiểm trước cho nhanh; chống đua thật sự nằm ở partial unique index (bắt P2002 bên dưới).
    if (await this.disputes.findActiveByBooking(booking.bookingId)) throw alreadyOpen();
    await this.assertPhotosUploaded(customerId, input.photoKeys);

    try {
      // 4. Một transaction: dispute + history + audit + Outbox `dispute.opened` (quy tắc 5).
      const dispute = await this.prisma.$transaction((tx) =>
        this.opener.open(
          {
            bookingId: booking.bookingId,
            customerId,
            technicianId: booking.technicianId,
            kind: input.kind,
            description: input.description,
            photoKeys: input.photoKeys,
          },
          { id: customerId, role: 'CUSTOMER' },
          tx,
        ),
      );
      return toDispute(dispute);
    } catch (error) {
      // Hai request đồng thời cùng qua bước 3: index duy nhất chỉ cho một bên thắng, bên kia nhận 409.
      if (isUniqueViolation(error)) throw alreadyOpen();
      throw error;
    }
  }

  async listMine(customerId: string, query: DisputeListQuery): Promise<DisputeList> {
    const rows = await this.disputes.listPage({ ...query, customerId });
    if (!rows) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        'Vị trí phân trang không hợp lệ',
        HttpStatus.BAD_REQUEST,
      );
    }
    const items = rows.slice(0, query.limit).map(toDispute);
    return {
      items,
      nextCursor: rows.length > query.limit ? items[items.length - 1].id : null,
    };
  }

  async getMine(customerId: string, id: string): Promise<DisputeDetail> {
    // Sai chủ cũng trả 404 trước khi ký URL để không tiết lộ khiếu nại có tồn tại.
    const row = await this.disputes.findOwned(id, customerId);
    if (!row) throw AppException.notFound('Không tìm thấy khiếu nại');
    return toDisputeDetail(row, this.storage);
  }

  // HC-115: đọc ảnh qua API. Sai chủ, sai khiếu nại hay sai ảnh đều trả 404 trước khi chạm kho ảnh.
  async photo(customerId: string, id: string, photoId: string): Promise<Buffer> {
    const row = await this.disputes.findOwned(id, customerId);
    const key = row && findPhotoKey(row, photoId);
    if (!key) throw AppException.notFound('Không tìm thấy ảnh');
    return this.storage.read(key);
  }

  // Ảnh phải nằm đúng thư mục của khách (chặn dùng ảnh của người khác) và đã được tải lên thật (head).
  // Khóa do server cấp có dạng cố định nên đối chiếu bằng regex chặt, không chỉ startsWith.
  private async assertPhotosUploaded(customerId: string, keys: string[]): Promise<void> {
    const pattern = new RegExp(`^disputes/${customerId}/[0-9a-f-]{36}\\.jpg$`);
    if (!keys.every((key) => pattern.test(key))) throw photoMissing();
    const objects = await Promise.all(keys.map((key) => this.storage.head(key)));
    if (
      objects.some(
        (object) =>
          !object ||
          object.size <= 0 ||
          object.size > PHOTO_MAX_BYTES ||
          !PHOTO_CONTENT_TYPES.has(object.contentType ?? ''),
      )
    ) {
      throw photoMissing();
    }
  }
}
