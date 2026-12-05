import { Injectable } from '@nestjs/common';
import type { ServiceDomain } from '@homecare/shared';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type {
  AddOn,
  CatalogSetting,
  RepairRoom,
  RepairUrgency,
  Service,
  Voucher,
} from '../../../generated/prisma/client';

/**
 * Layer repository của catalog (HC-17, PR #37, Repository pattern): chỗ DUY NHẤT trong module nói chuyện với Prisma
 * (quy tắc module-layout), nên đổi cách lưu dữ liệu chỉ sửa ở đây, service/controller không biết ORM.
 * Chỉ đọc, trả về row thô; chuyển thành DTO là việc của mapper. Được CatalogService gọi.
 */

/** The only place in the catalog module that talks to Prisma. Returns raw rows, never DTOs. */
@Injectable()
export class CatalogRepository {
  constructor(private readonly prisma: PrismaService) {}

  // `isActive: true`: dịch vụ ngừng bán không bao giờ ra app. Sắp xếp theo sortOrder rồi tên để thứ tự ổn định.
  findActiveServices(domain?: ServiceDomain): Promise<Service[]> {
    return this.prisma.service.findMany({
      where: { isActive: true, ...(domain ? { domain } : {}) },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
    });
  }

  // Dùng findFirst với `isActive` để dịch vụ đã ngừng bán cũng báo "không tồn tại" (404), giống id sai.
  findActiveServiceById(id: string): Promise<Service | null> {
    return this.prisma.service.findFirst({ where: { id, isActive: true } });
  }

  findActiveAddOns(): Promise<AddOn[]> {
    return this.prisma.addOn.findMany({ where: { isActive: true }, orderBy: { price: 'asc' } });
  }

  /**
   * Vì sao giới hạn lượt KHÔNG nằm trong `where`: nó so sánh hai cột (`usedCount < usageLimit`) và `usageLimit`
   * null nghĩa là không giới hạn, nên điều kiện khó viết/khó test bằng truy vấn. Để luật này ở một chỗ duy nhất
   * (domain/catalog.policy, unit-test được) thay vì chia đôi giữa SQL và code. Thời gian lọc ở DB để không kéo
   * về mọi voucher đã hết hạn.
   */
  /** Time window only; the usage cap compares two columns, which is decided in `catalog.policy`. */
  findVouchersInWindow(now: Date): Promise<Voucher[]> {
    return this.prisma.voucher.findMany({
      where: { startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: { code: 'asc' },
    });
  }

  findActiveRepairUrgencies(): Promise<RepairUrgency[]> {
    return this.prisma.repairUrgency.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
  }

  findActiveRepairRooms(): Promise<RepairRoom[]> {
    return this.prisma.repairRoom.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
  }

  // Bảng cấu hình nhỏ (4 dòng) nên đọc hết rồi để mapper dựng thành object có kiểu.
  findSettings(): Promise<CatalogSetting[]> {
    return this.prisma.catalogSetting.findMany();
  }
}
