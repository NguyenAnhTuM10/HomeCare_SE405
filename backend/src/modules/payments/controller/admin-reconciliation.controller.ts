/**
 * HC-61: route chỉ đọc cho admin đối soát giao dịch, IPN, hoàn tiền, sổ cái và chi trả tuần.
 * Không có route sửa số tiền trực tiếp; hoàn tiền và đánh dấu chi trả dùng route hiện có.
 */
import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../identity';
import {
  AdminLedgerQueryDto,
  AdminPaymentEventsQueryDto,
  AdminPaymentsQueryDto,
  AdminRefundsQueryDto,
} from '../dto/admin-reconciliation.dto';
import { ReconcileService } from '../service/reconcile.service';

@Roles('ADMIN')
@ApiTags('payments')
@ApiBearerAuth()
@Controller('payments/admin')
export class AdminReconciliationController {
  constructor(private readonly reconcile: ReconcileService) {}

  @Get('payments')
  listPayments(@Query() query: AdminPaymentsQueryDto) {
    return this.reconcile.listPayments(query);
  }

  @Get('payment-events')
  listPaymentEvents(@Query() query: AdminPaymentEventsQueryDto) {
    return this.reconcile.listPaymentEvents(query);
  }

  @Get('refunds')
  listRefunds(@Query() query: AdminRefundsQueryDto) {
    return this.reconcile.listRefunds(query);
  }

  @Get('ledger')
  listLedger(@Query() query: AdminLedgerQueryDto) {
    return this.reconcile.listLedger(query);
  }

  @Get('payouts')
  listPayouts() {
    return this.reconcile.listWeeklyPayouts();
  }
}
