// Controller đơn hàng. purchases/:id là đơn cha khi GET, các thao tác dùng id đơn con.
import {
  Controller,
  Get,
  Put,
  Body,
  Delete,
  Param,
  ParseUUIDPipe,
  Post,
  Header,
  Headers,
  Ip,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { Idempotent } from '../../../common/http/idempotency';
import {
  cartLineSchema,
  itemRefSchema,
  orderCheckoutSchema,
  orderReviewInputSchema,
  requestWithdrawalSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { AffiliateService } from '../service/affiliate.service';
import { CartService } from '../service/cart.service';
import { OrderCheckoutService } from '../service/order-checkout.service';
import { OrderWalletService } from '../service/order-wallet.service';
import { OrderService } from '../service/order.service';
import { ShippingService } from '../service/shipping.service';
class CartLineDto extends createZodDto(cartLineSchema) {}
class ItemRefDto extends createZodDto(itemRefSchema) {}
class OrderCheckoutDto extends createZodDto(orderCheckoutSchema) {}
class RequestWithdrawalDto extends createZodDto(requestWithdrawalSchema) {}
class OrderReviewInputDto extends createZodDto(orderReviewInputSchema) {}

@Roles('CUSTOMER')
@Controller('orders')
export class OrderController {
  constructor(
    private readonly carts: CartService,
    private readonly checkouts: OrderCheckoutService,
    private readonly service: OrderService,
    private readonly shipping: ShippingService,
    private readonly wallets: OrderWalletService,
    private readonly affiliates: AffiliateService,
  ) {}
  // GET /orders/cart
  @Get('cart')
  cart(@CurrentUser() user: AuthenticatedUser) {
    return this.carts.list(user.id);
  }
  // PUT /orders/cart
  @Put('cart')
  put(@CurrentUser() user: AuthenticatedUser, @Body() input: CartLineDto) {
    return this.carts.put(user.id, input);
  }
  // DELETE /orders/cart/:id
  @Delete('cart/:id')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.carts.remove(user.id, id);
  }
  // POST /orders/preview
  @Post('preview')
  preview(@CurrentUser() user: AuthenticatedUser, @Body() input: OrderCheckoutDto) {
    return this.checkouts.preview(user.id, input);
  }
  // POST /orders/
  @Post('')
  @Idempotent('orders:checkout')
  checkout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: OrderCheckoutDto,
    @Headers('idempotency-key') key: string,
    @Ip() ip: string,
  ) {
    return this.checkouts.checkout(user.id, input, key, ip);
  }
  // GET /orders/purchases
  @Get('purchases')
  purchases(@CurrentUser() user: AuthenticatedUser) {
    return this.service.purchases(user.id);
  }
  // GET /orders/purchases/:id
  @Get('purchases/:id')
  purchase(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.purchase(user.id, id);
  }
  // GET /orders/sales
  @Get('sales')
  sales(@CurrentUser() user: AuthenticatedUser) {
    return this.service.sales(user.id);
  }
  // GET /orders/sales/:id
  @Get('sales/:id')
  sale(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.sale(user.id, id);
  }
  // POST /orders/purchases/:id/cancel
  @Post('purchases/:id/cancel')
  @Idempotent('orders:cancel')
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.cancel(user.id, id);
  }
  // POST /orders/purchases/:id/confirm
  @Post('purchases/:id/confirm')
  @Idempotent('orders:confirm')
  confirm(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.shipping.confirm(user.id, id);
  }
  // POST /orders/purchases/:id/review
  @Post('purchases/:id/review')
  @Idempotent('orders:review')
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: OrderReviewInputDto,
  ) {
    return this.shipping.review(user.id, id, input);
  }
  // GET /orders/items/:itemId/photo
  @Get('items/:itemId/photo')
  @Roles('CUSTOMER', 'ADMIN')
  @Header('Cache-Control', 'private, no-store')
  async itemPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return new StreamableFile(await this.service.itemPhoto(user, itemId), { type: 'image/jpeg' });
  }
  // GET /orders/wallet: tiền bán và hoa hồng của chính người gọi.
  @Get('wallet')
  @Roles('CUSTOMER', 'TECHNICIAN')
  myWallet(@CurrentUser() user: AuthenticatedUser) {
    return this.wallets.read(user.id);
  }
  // POST /orders/wallet/withdrawals: nhập lại mật khẩu; tiền bị giữ ngay, admin chuyển khoản sau.
  @Post('wallet/withdrawals')
  @Roles('CUSTOMER', 'TECHNICIAN')
  @Idempotent('wallet:withdraw')
  withdraw(@CurrentUser() user: AuthenticatedUser, @Body() input: RequestWithdrawalDto) {
    return this.wallets.withdraw(user.id, input);
  }
  // GET /orders/affiliate: trang quản lý tiếp thị liên kết của chính người gọi.
  @Get('affiliate')
  @Roles('CUSTOMER', 'TECHNICIAN')
  affiliate(@CurrentUser() user: AuthenticatedUser) {
    return this.affiliates.dashboard(user.id);
  }
  // GET /orders/affiliate/promoters: người đang giới thiệu một món của chính người gọi.
  @Get('affiliate/promoters')
  promoters(@CurrentUser() user: AuthenticatedUser, @Query() item: ItemRefDto) {
    return this.affiliates.promoters(user.id, item);
  }
}
