/**
 * Layer controller HC-36/HC-105/HC-57: khai báo HTTP và quyền cho thanh toán, thu nhập.
 * Các service xử lý checkout, IPN, tiền mặt và sổ cái sau khi controller kiểm vai trò.
 */
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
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
import { CollectCashPaymentDto } from '../dto/cash-payment.dto';
import { CreatePaymentDto } from '../dto/create-payment.dto';
import { CreateDebtCheckoutDto, ReportUncollectedDto } from '../dto/customer-debt.dto';
import { CreateTopUpDto } from '../dto/create-top-up.dto';
import { ConfirmSatisfactionDto } from '../dto/earning.dto';
// HC-130: định kiểu và kiểm tra query của báo cáo tài chính.
import { FinanceSummaryQueryDto, PaymentMismatchQueryDto } from '../dto/finance-summary.dto';
import { MarkPayoutTransferredDto } from '../dto/payout.dto';
import { ConfirmManualRefundDto, CreateRefundDto, ReleaseManualRefundDto } from '../dto/refund.dto';
import { CashPaymentService } from '../service/cash-payment.service';
import { EarningService } from '../service/earning.service';
// HC-130: chuyển phần tổng hợp nhiều nguồn sang service.
import { FinanceSummaryService } from '../service/finance-summary.service';
import { PAYMENT_RETURN_CSP } from '../mapper/payment-return.mapper';
import { PaymentReturnService } from '../service/payment-return.service';
import { PaymentIpnService } from '../service/payment-ipn.service';
import { PaymentService } from '../service/payment.service';
import { PayoutService } from '../service/payout.service';
import { ManualRefundService } from '../service/manual-refund.service';
import { RefundService } from '../service/refund.service';
import { DebtCollectionService } from '../service/debt-collection.service';
import { TopUpService } from '../service/top-up.service';
import { TechnicianCollectionService } from '../service/technician-collection.service';

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentService,
    private readonly returns: PaymentReturnService,
    private readonly ipn: PaymentIpnService,
    private readonly cash: CashPaymentService,
    private readonly earnings: EarningService,
    private readonly refunds: RefundService,
    private readonly manualRefunds: ManualRefundService,
    private readonly payouts: PayoutService,
    private readonly debts: DebtCollectionService,
    private readonly topUps: TopUpService,
    private readonly collection: TechnicianCollectionService,
    // HC-130: dùng snapshot tài chính cho route chỉ dành cho admin.
    private readonly finance: FinanceSummaryService,
  ) {}

  @Get('debts/reportable')
  @Roles('TECHNICIAN')
  @ApiBearerAuth()
  listReportable(@CurrentUser() user: AuthenticatedUser) {
    return this.debts.listReportable(user.id);
  }

  @Post('debts/uncollected')
  @Roles('TECHNICIAN')
  @ApiBearerAuth()
  @Idempotent('customer-debt:uncollected')
  reportUncollected(@CurrentUser() user: AuthenticatedUser, @Body() dto: ReportUncollectedDto) {
    return this.debts.reportUncollected(dto.bookingId, user.id);
  }

  @Get('debts/me')
  @Roles('CUSTOMER')
  @ApiBearerAuth()
  listMyDebts(@CurrentUser() user: AuthenticatedUser) {
    return this.debts.listMine(user.id);
  }

  @Post('debts/:id/checkout')
  @Roles('CUSTOMER')
  @ApiBearerAuth()
  @Idempotent('customer-debt:checkout')
  checkoutDebt(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateDebtCheckoutDto,
    @Ip() ip: string,
  ) {
    return this.payments.createDebtCheckout(id, user.id, ip, dto.returnTo);
  }

  @Post('top-ups')
  @Roles('TECHNICIAN')
  @ApiBearerAuth()
  @Idempotent('technician:top-up')
  createTopUp(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTopUpDto,
    @Ip() ip: string,
  ) {
    return this.topUps.create(user.id, ip, dto.returnTo);
  }

  @Get('top-ups/:id')
  @Roles('TECHNICIAN')
  @ApiBearerAuth()
  getTopUp(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.topUps.get(id, user.id);
  }

  // CLAUDE.md quy tắc 5: Idempotency-Key theo khách giúp gửi lại lệnh tạo khi mất phản hồi.
  @Post()
  @Roles('CUSTOMER')
  @ApiBearerAuth()
  @Idempotent('payment:create')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreatePaymentDto, @Ip() ip: string) {
    return this.payments.create(dto.bookingId, user.id, ip, dto.returnTo);
  }

  @Post('refunds')
  @Roles('ADMIN')
  @ApiBearerAuth()
  @Idempotent('payment:refund')
  refund(
    @CurrentUser() actor: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey: string,
    @Body() dto: CreateRefundDto,
  ) {
    return this.refunds.refund({ ...dto, actor, idempotencyKey });
  }

  // HC-127: khoản hoàn cổng chưa xác nhận, admin cần thấy để thử lại hoặc chuyển khoản trả khách.
  @Get('refunds/pending')
  @Roles('ADMIN')
  @ApiBearerAuth()
  listPendingRefunds() {
    return this.manualRefunds.listPending();
  }

  // HC-127: nhận và bỏ nhận chỉ đổi người xử lý, nên không cần Idempotency-Key.
  @Post('refunds/:id/manual/claim')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  @ApiBearerAuth()
  claimManualRefund(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.manualRefunds.claim(id, actor.id);
  }

  @Post('refunds/:id/manual/release')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  @ApiBearerAuth()
  releaseManualRefund(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: ReleaseManualRefundDto,
  ) {
    return this.manualRefunds.release(id, dto, actor.id);
  }

  // Tạo hiệu lực tiền nên dùng Idempotency-Key chung (quy tắc 5). Gửi bằng khóa mới thì service vẫn nhận ra
  // đúng mã chuyển khoản đã dùng và trả kết quả cũ (R5).
  @Post('refunds/:id/manual')
  @Roles('ADMIN')
  @ApiBearerAuth()
  @Idempotent('payment:refund-manual')
  confirmManualRefund(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: ConfirmManualRefundDto,
  ) {
    return this.manualRefunds.confirm(id, dto, actor.id);
  }

  @Get('payouts')
  @Roles('ADMIN')
  @ApiBearerAuth()
  getWeeklyPayouts() {
    return this.payouts.list();
  }

  @Post('payouts/:technicianId/transferred')
  @Roles('ADMIN')
  @ApiBearerAuth()
  @Idempotent('earning:mark-payout-transferred')
  markPayoutTransferred(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('technicianId', ParseUUIDPipe) technicianId: string,
    @Body() dto: MarkPayoutTransferredDto,
  ) {
    return this.payouts.markTransferred(technicianId, dto, actor.id);
  }

  // HC-105: lấy KTV từ token để app chỉ cập nhật nút thu tiền trên lịch được giao.
  @Get('bookings/:bookingId/collection')
  @Roles('TECHNICIAN')
  @ApiBearerAuth()
  getCollection(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.collection.get(bookingId, user.id);
  }

  // PAY-6: KTV xác nhận đã thu. Service kiểm đúng phân công trước khi chốt lịch.
  @Post('cash/collected')
  @Roles('TECHNICIAN')
  @ApiBearerAuth()
  // PAY-6: dùng phạm vi mới để tránh phát lại phản hồi PENDING từ luồng cũ.
  @Idempotent('payment:cash-settlement')
  collectCash(@CurrentUser() user: AuthenticatedUser, @Body() dto: CollectCashPaymentDto) {
    return this.cash.collect(dto.bookingId, user.id);
  }

  // PAY-2: khách chính chủ xác nhận sau khi hoàn tất; key để gửi lại lệnh an toàn (quy tắc 5).
  @Post('earnings/confirm-satisfaction')
  @HttpCode(HttpStatus.OK)
  @Roles('CUSTOMER')
  @ApiBearerAuth()
  @Idempotent('earning:confirm-satisfaction')
  confirmSatisfaction(@CurrentUser() user: AuthenticatedUser, @Body() dto: ConfirmSatisfactionDto) {
    return this.earnings.confirmSatisfaction(dto.bookingId, user.id);
  }

  // Quy tắc 3: lấy KTV từ token để không cho client yêu cầu sổ cái của người khác.
  @Get('earnings/me')
  @Roles('TECHNICIAN')
  @ApiBearerAuth()
  getMyEarnings(@CurrentUser() user: AuthenticatedUser) {
    return this.earnings.getMine(user.id);
  }

  // ADR-0003: IPN là server-to-server nên không dùng JWT. Provider xác thực bằng HMAC.
  // Chuyển query thô để service ghi cả IPN sai cấu trúc và trả đúng JSON giao thức cổng.
  @Get('vnpay/ipn')
  @Public()
  @Header('Cache-Control', 'no-store')
  receiveIpn(@Query() query: unknown) {
    return this.ipn.handle(query);
  }

  // HC-126: trình duyệt không có JWT. Chặn lưu cache, gửi referrer và tải tài nguyên khác.
  @Get('vnpay/return')
  @Public()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @Header('Content-Security-Policy', PAYMENT_RETURN_CSP)
  // Bản web của app mở cổng ở cửa sổ riêng và tự đóng khi có kết quả; mặc định của helmet cắt đứt liên hệ đó.
  @Header('Cross-Origin-Opener-Policy', 'unsafe-none')
  receiveReturn(@Query() query: unknown) {
    return this.returns.render(query);
  }

  // HC-128: chỉ admin được đối chiếu mã giao dịch cổng để xử lý thu trùng.
  @Get('mismatches')
  @Roles('ADMIN')
  @ApiBearerAuth()
  listMismatches(@Query() query: PaymentMismatchQueryDto) {
    return this.finance.listMismatches(query.limit);
  }

  @Get('booking/:bookingId')
  @Roles('CUSTOMER')
  @ApiBearerAuth()
  getForBooking(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.payments.getForBooking(bookingId, user.id);
  }

  // HC-130: kiểm quyền admin và khoảng báo cáo trước khi đọc snapshot tài chính.
  @Get('finance/summary')
  @Roles('ADMIN')
  @ApiBearerAuth()
  getFinanceSummary(@Query() query: FinanceSummaryQueryDto) {
    return this.finance.summarize(query);
  }

  // ADR-0009: app đọc kết quả qua GET có kiểm chủ sở hữu khi trình duyệt quay về returnUrl.
  @Get(':id')
  @Roles('CUSTOMER')
  @ApiBearerAuth()
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(id, user.id);
  }
}
