/**
 * Cấu hình HC-36/HC-105/HC-57: API thanh toán và thu nhập, worker nghe sự kiện và chạy job nền.
 * AppModule và WorkerModule nạp qua index.ts để đăng ký đúng provider cho từng tiến trình.
 */
import { Module } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config';
import { QueueModule } from '../../infra/queue';
import { BookingModule } from '../booking';
import { CatalogModule } from '../catalog';
import { CustomerDebtsModule } from '../customer-debts';
import { UserDirectoryModule } from '../identity';
import { WalletModule } from '../wallet';
import { AdminReconciliationController } from './controller/admin-reconciliation.controller';
import { PaymentsController } from './controller/payments.controller';
import { EarningEventsListener } from './listener/earning-events.listener';
import { PaymentCreatedListener } from './listener/payment-created.listener';
import { EARNING_RELEASE } from './processor/earning-release.job';
import { EarningReleaseProcessor } from './processor/earning-release.processor';
import { PAYMENT_EXPIRY } from './processor/payment-expiry.job';
import { PaymentExpiryProcessor } from './processor/payment-expiry.processor';
import { MockVnpayProvider } from './provider/mock-vnpay.provider';
import { PAYMENT_PROVIDER } from './provider/payment-provider';
import { VnpayProvider } from './provider/vnpay.provider';
import { LedgerRepository } from './repository/ledger.repository';
import { PaymentRepository } from './repository/payment.repository';
import { DebtCollectionService } from './service/debt-collection.service';
import { RefundRepository } from './repository/refund.repository';
import { CashPaymentService } from './service/cash-payment.service';
import { TechnicianCollectionService } from './service/technician-collection.service';
import { EarningService } from './service/earning.service';
// HC-130: báo cáo tài chính chỉ phục vụ tiến trình API.
import { FinanceSummaryService } from './service/finance-summary.service';
import { PaymentExpiryService } from './service/payment-expiry.service';
import { PaymentReconcileRepository } from './repository/payment-reconcile.repository';
import { PaymentSettlementService } from './service/payment-settlement.service';
import { PaymentReturnService } from './service/payment-return.service';
import { PaymentReconcileService } from './service/payment-reconcile.service';
import {
  PAYMENT_RECONCILE,
  PaymentReconcileProcessor,
  PaymentReconcileScheduler,
} from './processor/payment-reconcile.processor';
import { PaymentIpnService } from './service/payment-ipn.service';
import { PayoutService } from './service/payout.service';
import { PaymentService } from './service/payment.service';
import { RecentPaymentService } from './service/recent-payment.service';
import { BookingSettlementService } from './service/booking-settlement.service';
import { TopUpSettlementService } from './service/top-up-settlement.service';
import { ManualRefundService } from './service/manual-refund.service';
import { PrepaidBookingService } from './service/prepaid-booking.service';
import { RefundCompletionService } from './service/refund-completion.service';
import { ReconcileService } from './service/reconcile.service';
import { RefundService } from './service/refund.service';
import { RefundLedgerService } from './service/refund-ledger.service';
import { DispatchLimitService } from './service/dispatch-limit.service';
import { TopUpService } from './service/top-up.service';
import { DispatchLimitBootstrapService } from './service/dispatch-limit-bootstrap.service';

@Module({
  imports: [BookingModule, CatalogModule, CustomerDebtsModule, UserDirectoryModule, WalletModule],
  controllers: [PaymentsController, AdminReconciliationController],
  exports: [
    PAYMENT_PROVIDER,
    RefundService,
    RecentPaymentService,
    PaymentReconcileService,
    PaymentRepository,
    LedgerRepository,
    DispatchLimitService,
    EarningService,
    PrepaidBookingService,
  ],
  providers: [
    // HC-57: phần API dùng chung service sổ cái, listener và processor chỉ nạp ở worker.
    LedgerRepository,
    DispatchLimitService,
    TopUpService,
    EarningService,
    PaymentRepository,
    DebtCollectionService,
    PaymentService,
    RefundService,
    // HC-127: luồng cổng và admin cùng khóa và đóng khoản hoàn qua một service.
    RefundCompletionService,
    PrepaidBookingService,
    ManualRefundService,
    RecentPaymentService,
    RefundLedgerService,
    PayoutService,
    // HC-130: đăng ký service cho route tổng hợp của admin.
    FinanceSummaryService,
    // HC-61: đọc dữ liệu đối soát cho admin.
    ReconcileService,
    RefundRepository,
    PaymentIpnService,
    PaymentSettlementService,
    // Dùng chung điều phối IPN, return và worker, mỗi đích giữ nghiệp vụ ghi riêng.
    BookingSettlementService,
    TopUpSettlementService,
    PaymentReturnService,
    PaymentReconcileRepository,
    PaymentReconcileService,
    CashPaymentService,
    TechnicianCollectionService,
    MockVnpayProvider,
    // HC-125: cổng chính thức; biến VNPAY_PROVIDER quyết định bản nào được dùng (ADR-0003).
    VnpayProvider,
    {
      provide: PAYMENT_PROVIDER,
      inject: [AppConfig, MockVnpayProvider, VnpayProvider],
      // [GoF: Strategy] Cấu hình chọn bản tích hợp qua token; service giữ nguyên luồng nghiệp vụ.
      useFactory: (config: AppConfig, mock: MockVnpayProvider, vnpay: VnpayProvider) => {
        const providers = { 'mock-vnpay': mock, vnpay };
        return providers[config.get('VNPAY_PROVIDER')];
      },
    },
  ],
})
export class PaymentsModule {}

// HC-105/HC-57: worker dùng service chung với API; HC-86 giao queue riêng cho mỗi processor.
@Module({
  imports: [
    // HC-128: cùng provider và service tất toán với API, chỉ worker đăng ký queue và timer.
    PaymentsModule,
    QueueModule.registerQueue({ name: PAYMENT_RECONCILE.queueName }),
    QueueModule.registerQueue({ name: PAYMENT_EXPIRY.queueName }),
    QueueModule.registerQueue({ name: EARNING_RELEASE.queueName }),
  ],
  providers: [
    PaymentReconcileProcessor,
    PaymentReconcileScheduler,
    PaymentCreatedListener,
    PaymentExpiryService,
    PaymentExpiryProcessor,
    DispatchLimitBootstrapService,
    EarningEventsListener,
    EarningReleaseProcessor,
  ],
})
export class PaymentsWorkerModule {}
