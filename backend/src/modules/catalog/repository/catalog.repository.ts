import { Injectable } from '@nestjs/common';
import type { ServiceDomain } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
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
 * CatalogService gọi để đọc dữ liệu báo giá (HC-29) và giữ lượt voucher trong transaction đặt lịch (HC-33).
 * Repository trả dữ liệu thô hoặc số dòng cập nhật để service xử lý nghiệp vụ.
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
  findActiveServiceById(id: string, tx?: DbClient): Promise<Service | null> {
    return (tx ?? this.prisma).service.findFirst({ where: { id, isActive: true } });
  }

  // Booking cũ vẫn hiển thị tên và nhóm dịch vụ đã ngừng bán (HC-33).
  getServiceSummary(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).service.findUniqueOrThrow({
      where: { id },
      select: { id: true, title: true, domain: true },
    });
  }

  findActiveAddOns(): Promise<AddOn[]> {
    return this.prisma.addOn.findMany({ where: { isActive: true }, orderBy: { price: 'asc' } });
  }

  // HC-29: chỉ add-on ĐANG BÁN theo danh sách id. Id không tồn tại hoặc đã tắt đơn giản là không có trong kết quả;
  // domain so số lượng tìm thấy với số id yêu cầu để phát hiện.
  findActiveAddOnsByIds(ids: string[], tx?: DbClient): Promise<AddOn[]> {
    return (tx ?? this.prisma).addOn.findMany({ where: { id: { in: ids }, isActive: true } });
  }

  // HC-29: một mức khẩn đang áp dụng; đã tắt hoặc sai id đều trả null.
  findActiveRepairUrgencyById(id: string, tx?: DbClient): Promise<RepairUrgency | null> {
    return (tx ?? this.prisma).repairUrgency.findFirst({ where: { id, isActive: true } });
  }

  // HC-29: tìm voucher theo mã, KHÔNG lọc thời gian/lượt dùng ở đây: để domain (isVoucherRedeemable) quyết định
  // và báo đúng lý do (hết hạn/hết lượt). `code` là unique, so khớp đúng như lưu (phân biệt hoa/thường theo DB).
  findVoucherByCode(code: string, tx?: DbClient): Promise<Voucher | null> {
    return (tx ?? this.prisma).voucher.findUnique({ where: { code } });
  }

  // [QUAN TRỌNG] BKG-2: kiểm lại thời gian và lượt ngay trong UPDATE. Khi hai transaction tranh lượt
  // cuối, PostgreSQL khóa dòng và kiểm lại điều kiện sau khi bên trước commit, nên chỉ một bên tăng được.
  incrementVoucherUseIfAvailable(code: string, now: Date, tx: DbClient): Promise<number> {
    return tx.$executeRaw`
      UPDATE vouchers
      SET used_count = used_count + 1
      WHERE code = ${code}
        AND starts_at <= ${now}
        AND ends_at > ${now}
        AND (usage_limit IS NULL OR used_count < usage_limit)
    `;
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
  findSettings(tx?: DbClient): Promise<CatalogSetting[]> {
    return (tx ?? this.prisma).catalogSetting.findMany();
  }
}
