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
 * CatalogService gọi để đọc dữ liệu báo giá (HC-29), tóm tắt dịch vụ và giữ lượt voucher (HC-33).
 * HC-121: chọn phiên bản checklist mới nhất khi đặt lịch và đọc lại đúng phiên bản đã lưu.
 * Repository trả dữ liệu thô hoặc số dòng cập nhật để service xử lý nghiệp vụ.
 */

// Danh sách và chi tiết booking cùng cần đúng ba trường để nhận diện dịch vụ (HC-33).
const serviceSummarySelect = { id: true, title: true, domain: true } as const;

/** The only place in the catalog module that talks to Prisma. Returns raw rows, never DTOs. */
/** Spring: @Repository. Đường đi: CatalogService → đây → Prisma để lấy dịch vụ và giá. */
@Injectable()
export class CatalogRepository {
  listRepairItems(tx?: DbClient) {
    return (tx ?? this.prisma).repairItem.findMany({ orderBy: { code: 'asc' } });
  }
  constructor(private readonly prisma: PrismaService) {}

  async releaseVoucher(code: string, tx: DbClient): Promise<void> {
    await tx.voucher.updateMany({
      where: { code, usedCount: { gt: 0 } },
      data: { usedCount: { decrement: 1 } },
    });
  }

  // `isActive: true`: dịch vụ ngừng bán không bao giờ ra app. Sắp xếp theo sortOrder rồi tên để thứ tự ổn định.
  findActiveServices(domain?: ServiceDomain): Promise<Service[]> {
    return this.prisma.service.findMany({
      // Spec resale §6.1: cả truy vấn lọc đích danh cũng không thấy nhóm nội bộ.
      where: { isActive: true, NOT: { domain: 'INSPECTION' }, ...(domain ? { domain } : {}) },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
    });
  }

  // Dùng findFirst với `isActive` để dịch vụ đã ngừng bán cũng báo "không tồn tại" (404), giống id sai.
  // Spec resale §6.1: mặc định ẩn kiểm định như id không tồn tại để không lộ dịch vụ.
  findActiveServiceById(
    id: string,
    tx?: DbClient,
    allowInspection = false,
  ): Promise<Service | null> {
    return (tx ?? this.prisma).service.findFirst({
      where: { id, isActive: true, ...(allowInspection ? {} : { domain: { not: 'INSPECTION' } }) },
    });
  }

  // Spec resale §9: luồng đồ cũ tra mã đang nhận đặt và chỉ lấy trường tạo lịch.
  findActiveInspectionServiceByCode(code: string, tx?: DbClient) {
    return (tx ?? this.prisma).service.findFirst({
      where: { code, domain: 'INSPECTION', isActive: true },
      select: { id: true, title: true, basePrice: true, durationMin: true },
    });
  }

  // Booking cũ vẫn hiển thị tên và nhóm dịch vụ đã ngừng bán (HC-33).
  getServiceSummary(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).service.findUniqueOrThrow({
      where: { id },
      select: serviceSummarySelect,
    });
  }

  // Gom các ID của trang vào một truy vấn để tránh N+1 và vẫn đọc được dịch vụ đã ngừng bán.
  getServiceSummaries(ids: string[], tx?: DbClient) {
    return (tx ?? this.prisma).service.findMany({
      where: { id: { in: ids } },
      select: serviceSummarySelect,
    });
  }

  // Số phiên bản quyết định mẫu mới nhất của dịch vụ; booking chỉ cần ID để lưu.
  findLatestChecklistTemplate(serviceId: string, tx: DbClient) {
    return tx.checklistTemplate.findFirst({
      where: { serviceId },
      orderBy: { version: 'desc' },
      select: { id: true },
    });
  }

  // Khóa ngoại booking giữ mẫu còn tồn tại; dùng mã mục để ổn định thứ tự nếu trùng sortOrder.
  getChecklistTemplate(id: string) {
    return this.prisma.checklistTemplate.findUniqueOrThrow({
      where: { id },
      select: {
        version: true,
        items: {
          select: { code: true, label: true, required: true, sortOrder: true },
          orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
        },
      },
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
  findVoucherByCode(code: string, tx?: DbClient, customerId?: string): Promise<Voucher | null> {
    return (tx ?? this.prisma).voucher.findUnique({
      where: { code, OR: [{ ownerId: null }, { ownerId: customerId ?? null }] },
    });
  }

  createRefundVoucher(code: string, ownerId: string, amount: number, startsAt: Date, tx: DbClient) {
    return tx.voucher.create({
      data: {
        code,
        ownerId,
        discountType: 'FIXED',
        value: amount,
        minOrder: amount,
        usageLimit: 1,
        startsAt,
        endsAt: new Date('9999-12-31T00:00:00.000Z'),
      },
    });
  }

  // [QUAN TRỌNG] BKG-2: kiểm lại thời gian và lượt ngay trong UPDATE. Khi hai transaction tranh lượt
  // cuối, PostgreSQL khóa dòng và kiểm lại điều kiện sau khi bên trước commit, nên chỉ một bên tăng được.
  incrementVoucherUseIfAvailable(
    code: string,
    now: Date,
    tx: DbClient,
    customerId?: string,
  ): Promise<number> {
    return tx.$executeRaw`
      UPDATE vouchers
      SET used_count = used_count + 1
      WHERE code = ${code}
        AND (owner_id IS NULL OR owner_id = ${customerId ?? null}::uuid)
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
  findVouchersInWindow(now: Date, customerId?: string): Promise<Voucher[]> {
    return this.prisma.voucher.findMany({
      where: {
        startsAt: { lte: now },
        endsAt: { gt: now },
        OR: [{ ownerId: null }, { ownerId: customerId ?? null }],
      },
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
