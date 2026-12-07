/**
 * Cấu hình module HC-36/HC-105: API nhận thanh toán, worker xử lý hết hạn và tự xác nhận tiền mặt.
 * AppModule và WorkerModule nạp qua index.ts để đăng ký đúng provider cho từng tiến trình.
 */
import { Module } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config';
import { QueueModule } from '../../infra/queue';
import { BookingModule } from '../booking';
import { PaymentsController } from './controller/payments.controller';
import { CashCollectedListener } from './listener/cash-collected.listener';
import { PaymentCreatedListener } from './listener/payment-created.listener';
import { CASH_AUTO_CONFIRM } from './processor/cash-auto-confirm.job';
import { CashAutoConfirmProcessor } from './processor/cash-auto-confirm.processor';
import { PAYMENT_EXPIRY } from './processor/payment-expiry.job';
import { PaymentExpiryProcessor } from './processor/payment-expiry.processor';
import { MockVnpayProvider } from './provider/mock-vnpay.provider';
import { PAYMENT_PROVIDER } from './provider/payment-provider';
import { PaymentRepository } from './repository/payment.repository';
import { CashPaymentService } from './service/cash-payment.service';
import { PaymentExpiryService } from './service/payment-expiry.service';
import { PaymentIpnService } from './service/payment-ipn.service';
import { PaymentService } from './service/payment.service';

@Module({
  imports: [BookingModule],
  controllers: [PaymentsController],
  providers: [
    PaymentRepository,
    PaymentService,
    PaymentIpnService,
    CashPaymentService,
    MockVnpayProvider,
    {
      provide: PAYMENT_PROVIDER,
      inject: [AppConfig, MockVnpayProvider],
      // [GoF: Strategy] Cấu hình chọn bản tích hợp qua token; service giữ nguyên luồng nghiệp vụ.
      useFactory: (config: AppConfig, mock: MockVnpayProvider) => {
        const providers = { 'mock-vnpay': mock };
        return providers[config.get('VNPAY_PROVIDER')];
      },
    },
  ],
})
export class PaymentsModule {}

// HC-105: worker dùng cùng service nghiệp vụ với API. HC-86 giao một queue riêng cho mỗi processor.
@Module({
  imports: [
    BookingModule,
    QueueModule.registerQueue({ name: PAYMENT_EXPIRY.queueName }),
    QueueModule.registerQueue({ name: CASH_AUTO_CONFIRM.queueName }),
  ],
  providers: [
    PaymentRepository,
    PaymentCreatedListener,
    PaymentExpiryService,
    PaymentExpiryProcessor,
    CashPaymentService,
    CashCollectedListener,
    CashAutoConfirmProcessor,
  ],
})
export class PaymentsWorkerModule {}
