// Controller đơn hàng. purchases/:id là đơn cha khi GET, các thao tác dùng id đơn con.
import { Controller, Post, Param, ParseUUIDPipe, Get } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { Idempotent } from '../../../common/http/idempotency';

import { ShippingService } from '../service/shipping.service';

@Roles('CUSTOMER')
@Controller('orders')
export class ShippingController {
  constructor(private readonly service: ShippingService) {}
  // POST /orders/sales/:id/handover
  @Post('sales/:id/handover')
  @Idempotent('orders:handover')
  handover(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.handover(user.id, id);
  }
  // GET /orders/shipments/:id
  @Get('shipments/:id')
  track(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.track(user.id, id);
  }
}
