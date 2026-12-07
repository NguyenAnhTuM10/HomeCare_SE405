/**
 * Layer repository (HC-18, PR #36): REPOSITORY pattern, nơi duy nhất của module booking chạm Prisma.
 * BookingTransitionService gọi vào đây; domain không biết gì về DB. Mỗi hàm nhận tx? tùy chọn:
 * có tx thì chạy trong transaction của caller (đọc + ghi cùng một ảnh nhất quán), không có thì dùng client thường.
 */
import { Injectable } from '@nestjs/common';
import type { BookingStatus } from '@homecare/shared';
import type { Booking, Prisma } from '../../../generated/prisma/client';
import type { ActorKind } from '../domain/booking.state';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

/** The only place in the booking module that talks to Prisma. */
@Injectable()
export class BookingRepository {
  constructor(private readonly prisma: PrismaService) {}

  // Đọc theo id, không lọc chủ sở hữu: chỉ dùng nội bộ (service/job hệ thống), KHÔNG dùng cho request của khách.
  findById(id: string, tx?: DbClient): Promise<Booking | null> {
    return (tx ?? this.prisma).booking.findUnique({ where: { id } });
  }

  /** Returns null when the booking does not belong to the customer (IDOR guard). */
  // Điều kiện sở hữu nằm ngay trong WHERE (id + customerId). Booking của người khác trả null để controller
  // trả 404 chứ không phải 403: 403 sẽ lộ "id này có tồn tại", 404 thì kẻ dò id không phân biệt được (chống IDOR).
  findOwnedById(id: string, customerId: string, tx?: DbClient): Promise<Booking | null> {
    return (tx ?? this.prisma).booking.findFirst({ where: { id, customerId } });
  }

  // Khóa bi quan (row lock) dòng booking tới hết transaction của caller: SELECT ... FOR UPDATE.
  // Dùng khi module khác (vd technician, HC-35) cần đọc ngữ cảnh rồi quyết định trong cùng transaction:
  // request song song trên cùng booking phải chờ, nên không ai đọc được trạng thái cũ giữa chừng.
  // Bắt buộc có tx: khóa ngoài transaction sẽ nhả ngay sau câu lệnh, vô nghĩa.
  async lockById(id: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM "bookings" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  // Đọc gọn các field module khác cần để chuẩn bị chuyển trạng thái (HC-35), không trả cả dòng booking
  // (địa chỉ, giá… không phải việc của họ). `service.domain` đọc qua quan hệ Prisma tới bảng services của
  // catalog: cả booking và catalog đều thuộc gói 1. TODO: đổi sang CatalogService khi #37 đã merge.
  findWorkflowContext(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).booking.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        technicianId: true,
        customerId: true,
        version: true,
        scheduledStart: true,
        service: { select: { domain: true } },
      },
    });
  }

  // Đọc gọn các field chat khách–thợ cần (HC-45, gói 3): ai là khách, ai là thợ đang gán, trạng thái, và lần
  // chuyển sang COMPLETED/CANCELLED gần nhất để tính mốc chỉ đọc. Không lọc chủ sở hữu: support tự kiểm tra.
  findChatContext(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).booking.findUnique({
      where: { id },
      select: {
        customerId: true,
        technicianId: true,
        status: true,
        statusHistory: {
          where: { to: { in: ['COMPLETED', 'CANCELLED'] } },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    });
  }

  // Như findById nhưng ném lỗi nếu không có; dùng sau khi đã chắc chắn tồn tại (đọc lại bản mới sau khi update).
  getById(id: string, tx?: DbClient): Promise<Booking> {
    return (tx ?? this.prisma).booking.findUniqueOrThrow({ where: { id } });
  }

  // Dùng updateMany (không phải update) vì WHERE có version không phải khóa duy nhất; updateMany trả count để
  // biết có thắng cuộc đua không. increment version trong cùng câu lệnh nên không có khoảng hở.
  /** Optimistic update: returns the number of rows updated (0 when the version moved on). */
  async updateStatusIfVersion(
    id: string,
    version: number,
    data: Prisma.BookingUncheckedUpdateManyInput,
    tx?: DbClient,
  ): Promise<number> {
    const result = await (tx ?? this.prisma).booking.updateMany({
      where: { id, version },
      data: { ...data, version: { increment: 1 } },
    });
    return result.count;
  }

  // Thêm một dòng lịch sử (append-only, không bao giờ sửa/xóa). Gọi cùng tx với update để khớp trạng thái.
  addStatusHistory(
    data: {
      bookingId: string;
      from: BookingStatus;
      to: BookingStatus;
      actorId: string | null;
      actorRole: ActorKind;
      reason?: string;
      metadata: Prisma.InputJsonValue;
    },
    tx?: DbClient,
  ) {
    return (tx ?? this.prisma).bookingStatusHistory.create({ data });
  }
}
