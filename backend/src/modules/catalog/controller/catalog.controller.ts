import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { BookingOptionsResponse, RepairOptionsResponse, ServiceView } from '@homecare/shared';
import { ListServicesQueryDto } from '../dto/catalog.dto';
import { Authenticated } from '../../../common/http/authenticated.decorator';
import { CatalogService } from '../service/catalog.service';

/**
 * Layer controller của catalog (HC-17, PR #37): chỉ nhận HTTP, validate đầu vào rồi gọi CatalogService.
 * Luồng một chiều: controller -> service -> repository; controller không biết Prisma.
 *
 * Ai được gọi: mọi người dùng ĐÃ đăng nhập (khách, KTV, admin). Không có `@Public()` nên khách vãng lai nhận 401
 * (deny by default: guard JWT toàn cục chặn). Không có `@Roles()` vì danh mục dịch vụ không nhạy cảm theo vai trò.
 * Các route đều GET, chỉ đọc, nên không cần `@Idempotent` (chỉ POST tạo tiền mới cần).
 */
// Khai báo rõ "chỉ cần đăng nhập" cho cả controller: từ khi `dev` bật deny-by-default ở RolesGuard,
// route không có @Public/@Authenticated/@Roles sẽ bị 403 và test route-access fail.
@Authenticated()
@ApiTags('catalog')
@ApiBearerAuth()
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  // Danh sách dịch vụ đang bán; `?domain=` lọc theo nhóm (CLEANING / REPAIR / APPLIANCE). Query đã qua zod strict.
  @Get('services')
  listServices(@Query() query: ListServicesQueryDto): Promise<ServiceView[]> {
    return this.catalog.listServices(query.domain);
  }

  // Chi tiết một dịch vụ; ParseUUIDPipe chặn id sai định dạng bằng 400 trước khi xuống DB.
  @Get('services/:id')
  getService(@Param('id', new ParseUUIDPipe()) id: string): Promise<ServiceView> {
    return this.catalog.getService(id);
  }

  // Dữ liệu màn đặt lịch vệ sinh: phí sàn F, add-on, voucher còn dùng được (để tính G và D phía app).
  @Get('booking-options')
  getBookingOptions(): Promise<BookingOptionsResponse> {
    return this.catalog.getBookingOptions();
  }

  // Dữ liệu màn sửa chữa: phí kiểm tra, tỷ lệ/ngày bảo hành, mức khẩn cấp, danh sách phòng.
  @Get('repair-options')
  getRepairOptions(): Promise<RepairOptionsResponse> {
    return this.catalog.getRepairOptions();
  }
}
