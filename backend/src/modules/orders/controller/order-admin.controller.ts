// Controller đơn hàng. purchases/:id là đơn cha khi GET, các thao tác dùng id đơn con.
import { Controller, Get, Query, Post, Param, ParseUUIDPipe, Body } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { Idempotent } from '../../../common/http/idempotency';
import { adminOrderQuerySchema, resolveReturnSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { OrderAdminService } from '../service/order-admin.service';
import { OrderRefundService } from '../service/order-refund.service';
class AdminOrderQueryDto extends createZodDto(adminOrderQuerySchema) {}
class ResolveReturnDto extends createZodDto(resolveReturnSchema) {}

@Roles('ADMIN')
@Controller('admin/orders')
export class OrderAdminController {
  constructor(
    private readonly service: OrderAdminService,
    private readonly refunds: OrderRefundService,
  ) {}
  // GET /admin/orders/
  @Get('')
  list(@CurrentUser() user: AuthenticatedUser, @Query() input: AdminOrderQueryDto) {
    return this.service.list(user.id, input);
  }
  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(id);
  }
  // POST /admin/orders/:id/retry-refund
  @Post(':id/retry-refund')
  @Idempotent('orders:retry-refund')
  retryRefund(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.refunds.retry(id, user.id);
  }
  // POST /admin/orders/:id/resolve
  @Post(':id/resolve')
  @Idempotent('orders:resolve')
  resolve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: ResolveReturnDto,
  ) {
    return this.service.resolve(user.id, id, input);
  }
}
