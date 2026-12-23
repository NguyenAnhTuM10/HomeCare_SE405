/**
 * Layer controller: quản trị sàn đồ cũ (spec §7), chỉ ADMIN. Mỗi route gọi đúng một hàm service.
 * Lệnh ghi trả lại chi tiết mới nhất để web cập nhật ngay, không phải đoán.
 * Spring: @RestController. Đường đi: web admin → đây → ResaleAdminQueryService (đọc) hoặc ResaleModerationService
 * (quyết định).
 */
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import {
  AdminResaleListingsQueryDto,
  AdminResaleReasonDto,
  AdminResaleReportsQueryDto,
  AdminResaleResolveDto,
  AdminResaleRestoreDto,
} from '../dto/resale-admin.dto';
import { ResaleAdminQueryService } from '../service/resale-admin-query.service';
import { ResaleModerationService } from '../service/resale-moderation.service';

@ApiTags('admin-resale')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/resale')
export class ResaleAdminController {
  constructor(
    private readonly queries: ResaleAdminQueryService,
    private readonly moderation: ResaleModerationService,
  ) {}

  @Get('listings')
  listings(@Query() query: AdminResaleListingsQueryDto) {
    return this.queries.listings(query);
  }

  @Get('listings/:id')
  @Header('Cache-Control', 'private, no-store')
  listing(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.queries.listing(id);
  }

  @Post('listings/:id/suspend')
  @HttpCode(200)
  async suspend(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() { reason }: AdminResaleReasonDto,
  ) {
    await this.moderation.suspend(admin.id, id, reason);
    return this.queries.listing(id);
  }

  @Post('listings/:id/restore')
  @HttpCode(200)
  async restore(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: AdminResaleRestoreDto,
  ) {
    await this.moderation.restore(admin.id, id, body);
    return this.queries.listing(id);
  }

  @Get('reports')
  reports(@Query() query: AdminResaleReportsQueryDto) {
    return this.queries.reports(query);
  }

  @Get('reports/:id')
  @Header('Cache-Control', 'private, no-store')
  report(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.queries.report(id);
  }

  @Post('reports/:id/resolve')
  @HttpCode(200)
  async resolve(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: AdminResaleResolveDto,
  ) {
    await this.moderation.resolve(admin.id, id, body);
    return this.queries.report(id);
  }

  @Post('users/:id/block')
  @HttpCode(204)
  block(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() { reason }: AdminResaleReasonDto,
  ) {
    return this.moderation.blockUser(admin.id, id, reason);
  }

  @Post('users/:id/unblock')
  @HttpCode(204)
  unblock(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() { reason }: AdminResaleReasonDto,
  ) {
    return this.moderation.unblockUser(admin.id, id, reason);
  }

  @Get('technician-stats')
  technicianStats() {
    return this.queries.technicianStats();
  }
}
