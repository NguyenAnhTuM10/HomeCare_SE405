/**
 * Cấu hình module HC-36: API mở checkout và nhận IPN, worker xử lý hết hạn.
 * AppModule và WorkerModule nạp qua index.ts để đăng ký đúng provider cho từng tiến trình.
 */
import { Module } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config';
import { QueueModule } from '../../infra/queue';
import { BookingModule } from '../booking';
import { PaymentsController } from './controller/payments.controller';
import { PaymentCreatedListener } from './listener/payment-created.listener';
import { PAYMENT_EXPIRY } from './processor/payment-expiry.job';
import { PaymentExpiryProcessor } from './processor/payment-expiry.processor';
import { MockVnpayProvider } from './provider/mock-vnpay.provider';
import { PAYMENT_PROVIDER } from './provider/payment-provider';
import { PaymentRepository } from './repository/payment.repository';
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

// Outbox và BullMQ chỉ chạy phía worker, nên API không nạp listener hay processor.
@Module({
  imports: [QueueModule.registerQueue({ name: PAYMENT_EXPIRY.queueName })],
  providers: [
    PaymentRepository,
    PaymentCreatedListener,
    PaymentExpiryService,
    PaymentExpiryProcessor,
  ],
})
export class PaymentsWorkerModule {}
