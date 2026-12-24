/**
 * Cửa công khai module payments HC-36/HC-105/HC-57 cho AppModule và WorkerModule.
 * Xuất RefundService để support áp dụng quyết định hoàn tiền của HC-63.
 */
export { PaymentsModule, PaymentsWorkerModule } from './payments.module';
export { RefundService, type RefundInput } from './service/refund.service';
// HC-98: profile đọc giao dịch gần đây của khách qua cổng công khai này.
export { RecentPaymentService } from './service/recent-payment.service';
export {
  ORDER_PAYMENT_TARGET,
  type OrderPaymentTarget,
  type OrderCandidate,
} from './order-payment.target';
export {
  PAYMENT_PROVIDER,
  GatewayRefundRejectedError,
  type PaymentProvider,
} from './provider/payment-provider';
export type { FinalStatus } from './domain/settlement.policy';
export type { GatewayResult } from './domain/gateway-result';
export { dispatchBlocks } from './repository/dispatch-blocks';
