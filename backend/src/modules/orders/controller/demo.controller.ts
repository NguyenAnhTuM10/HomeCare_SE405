// Controller đơn hàng. purchases/:id là đơn cha khi GET, các thao tác dùng id đơn con.
import { Controller, Post, Param, ParseUUIDPipe, Body, UseGuards } from '@nestjs/common';
import { DemoEnabledGuard } from '../../../common/http/demo-enabled.guard';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { Idempotent } from '../../../common/http/idempotency';
import { orderDeadlineSchema, advanceShipmentSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { DemoService } from '../service/demo.service';
class OrderDeadlineDto extends createZodDto(orderDeadlineSchema) {}
class AdvanceShipmentDto extends createZodDto(advanceShipmentSchema) {}

@Roles('ADMIN')
@UseGuards(DemoEnabledGuard)
@Controller('admin/orders')
export class DemoController {
  constructor(private readonly service: DemoService) {}
  // POST /admin/orders/:id/accelerate
  @Post(':id/accelerate')
  @Idempotent('orders:accelerate')
  accelerate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: OrderDeadlineDto,
  ) {
    return this.service.accelerate(user.id, id, input);
  }
  // POST /admin/orders/:id/advance
  @Post(':id/advance')
  @Idempotent('orders:advance')
  advance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: AdvanceShipmentDto,
  ) {
    return this.service.advance(user.id, id, input);
  }
}
