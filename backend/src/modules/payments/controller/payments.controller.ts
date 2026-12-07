/**
 * Layer controller HC-36: khai báo HTTP và quyền truy cập cho API thanh toán.
 * Gọi PaymentService cho khách và PaymentIpnService cho callback cổng.
 */
import {
  Body,
  Controller,
  Get,
  Header,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Idempotent } from '../../../common/http/idempotency';
import { Public } from '../../../common/http/public.decorator';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { CreatePaymentDto } from '../dto/create-payment.dto';
import { PaymentIpnService } from '../service/payment-ipn.service';
import { PaymentService } from '../service/payment.service';

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentService,
    private readonly ipn: PaymentIpnService,
  ) {}

  // CLAUDE.md quy tắc 5: Idempotency-Key theo khách giúp gửi lại lệnh tạo khi mất phản hồi.
  @Post()
  @Roles('CUSTOMER')
  @ApiBearerAuth()
  @Idempotent('payment:create')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreatePaymentDto, @Ip() ip: string) {
    return this.payments.create(dto.bookingId, user.id, ip);
  }

  // ADR-0003: IPN là server-to-server nên không dùng JWT. Provider xác thực bằng HMAC.
  // Chuyển query thô để service ghi cả IPN sai cấu trúc và trả đúng JSON giao thức cổng.
  @Get('vnpay/ipn')
  @Public()
  @Header('Cache-Control', 'no-store')
  receiveIpn(@Query() query: unknown) {
    return this.ipn.handle(query);
  }

  // ADR-0009: app đọc kết quả qua GET có kiểm chủ sở hữu khi trình duyệt quay về returnUrl.
  @Get(':id')
  @Roles('CUSTOMER')
  @ApiBearerAuth()
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(id, user.id);
  }
}
