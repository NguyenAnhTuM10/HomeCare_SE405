/** API duyệt rút tiền cho admin. Số tiền và tài khoản lấy từ yêu cầu đã lưu, admin chỉ gửi mã giao dịch hoặc lý do. */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  adminWithdrawalQuerySchema,
  payWithdrawalSchema,
  rejectWithdrawalSchema,
  releaseWithdrawalSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { WithdrawalService } from '../service/withdrawal.service';

class AdminWithdrawalQueryDto extends createZodDto(adminWithdrawalQuerySchema) {}
class PayWithdrawalDto extends createZodDto(payWithdrawalSchema) {}
class RejectWithdrawalDto extends createZodDto(rejectWithdrawalSchema) {}
class ReleaseWithdrawalDto extends createZodDto(releaseWithdrawalSchema) {}

@Roles('ADMIN')
@ApiTags('wallet')
@ApiBearerAuth()
@Controller('admin/wallet/withdrawals')
export class WithdrawalAdminController {
  constructor(private readonly withdrawals: WithdrawalService) {}

  @Get()
  list(@CurrentUser() admin: AuthenticatedUser, @Query() { status }: AdminWithdrawalQueryDto) {
    return this.withdrawals.listForAdmin(status, admin.id);
  }

  // Bốn thao tác đều khóa dòng và gửi lại an toàn, nên không cần Idempotency-Key.
  @Post(':id/claim')
  @HttpCode(200)
  claim(@CurrentUser() admin: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.withdrawals.claim(id, admin.id);
  }

  @Post(':id/release')
  @HttpCode(200)
  release(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: ReleaseWithdrawalDto,
  ) {
    return this.withdrawals.release(id, admin.id, input);
  }

  @Post(':id/pay')
  @HttpCode(200)
  pay(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { reference }: PayWithdrawalDto,
  ) {
    return this.withdrawals.pay(id, admin.id, reference);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { note }: RejectWithdrawalDto,
  ) {
    return this.withdrawals.reject(id, admin.id, note);
  }
}
