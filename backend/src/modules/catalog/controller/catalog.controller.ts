import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type {
  BookingOptionsResponse,
  QuoteResponse,
  RepairItem,
  RepairOptionsResponse,
  ServiceView,
} from '@homecare/shared';
import { ListServicesQueryDto, QuoteRequestDto, RepairOptionsQueryDto } from '../dto/catalog.dto';
import { Authenticated } from '../../../common/http/authenticated.decorator';
import { CurrentUser, type AuthenticatedUser } from '../../identity';
import { CatalogService } from '../service/catalog.service';

/**
 * Layer controller của catalog (HC-17, PR #37): chỉ nhận HTTP, validate đầu vào rồi gọi CatalogService.
 * Luồng một chiều: controller -> service -> repository; controller không biết Prisma.
 *
 * Ai được gọi: mọi người dùng ĐÃ đăng nhập (khách, KTV, admin). Không có `@Public()` nên khách vãng lai nhận 401
 * (deny by default: guard JWT toàn cục chặn). Không có `@Roles()` vì danh mục dịch vụ không nhạy cảm theo vai trò.
 * Các route GET chỉ đọc nên không cần `@Idempotent`. HC-29: `POST /quotes` cũng không cần `Idempotency-Key` vì nó
 * KHÔNG tạo tiền và không ghi DB (chỉ tính toán); gọi lại bao nhiêu lần cũng cùng kết quả.
 */
// Khai báo rõ "chỉ cần đăng nhập" cho cả controller: từ khi `dev` bật deny-by-default ở RolesGuard,
// route không có @Public/@Authenticated/@Roles sẽ bị 403 và test route-access fail.
/** Spring: @RestController. Đường đi: HTTP → đây → CatalogService để tra danh mục. */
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
  getBookingOptions(@CurrentUser() user: AuthenticatedUser): Promise<BookingOptionsResponse> {
    return this.catalog.getBookingOptions(undefined, user.id);
  }

  // Dữ liệu màn sửa chữa: phí kiểm tra, tỷ lệ/ngày bảo hành, mức khẩn cấp, danh sách phòng.
  @Get('repair-items')
  listRepairItems() {
    return this.catalog.listRepairItems();
  }

  @Get('repair-options')
  getRepairOptions(
    @Query() query: RepairOptionsQueryDto,
  ): Promise<RepairOptionsResponse | RepairItem[]> {
    return query.category
      ? this.catalog.listRepairItems(undefined, query.category)
      : this.catalog.getRepairOptions();
  }

  // HC-29: báo giá phía server (T = G + F - D). POST vì có body, nhưng không tạo tài nguyên nên trả 200 (không phải 201).
  // Body đã qua zod strict (QuoteRequestDto): client chỉ gửi ID/mã voucher, không gửi được tiền.
  @Post('quotes')
  @HttpCode(200)
  async quote(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: QuoteRequestDto,
  ): Promise<QuoteResponse> {
    // Giữ hợp đồng HTTP của HC-29, dữ liệu snapshot HC-33 chỉ dùng ở phía server.
    const { booking: _booking, ...response } = await this.catalog.quote(
      body,
      undefined,
      undefined,
      user.id,
    );
    return response;
  }
}
