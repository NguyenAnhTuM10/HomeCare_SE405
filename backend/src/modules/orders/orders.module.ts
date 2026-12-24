/**
 * Module đơn hàng: API cho người mua, người bán, admin; worker cho mọi thời hạn, vận đơn giả lập và hoàn tiền.
 * Global để `payments` nhận `ORDER_PAYMENT_TARGET`, `shop` và `resale` nhận `SELLER_BALANCE` mà không import ngược về đây.
 */
import { Global, Module } from '@nestjs/common';
import { SELLER_BALANCE } from '../../common/market/seller-balance';
import { StorageModule } from '../../infra/storage';
import { UserDirectoryModule } from '../identity';
import { MarketItemModule } from '../market';
import { ORDER_PAYMENT_TARGET, PaymentsModule } from '../payments';
import { ProfileModule } from '../profile';
import { RealtimeEmitterModule } from '../realtime';
import { ResaleSaleModule } from '../resale';
import { ShopCoreModule } from '../shop';
import { ReferralModule } from '../social';
import { DemoController } from './controller/demo.controller';
import { OrderAdminController } from './controller/order-admin.controller';
import { OrderController } from './controller/order.controller';
import { ReturnController } from './controller/return.controller';
import { ShippingController } from './controller/shipping.controller';
import { OrderRepository } from './repository/order.repository';
import { DemoService } from './service/demo.service';
import { FulfilmentService } from './service/fulfilment.service';
import { FulfilmentWorker } from './service/fulfilment-worker';
import { OrderAdminService } from './service/order-admin.service';
import { OrderCheckoutService } from './service/order-checkout.service';
import { OrderEventsListener } from './service/order-events.listener';
import { HoldExpiryService, ReportExpiryService } from './service/order-expiry.service';
import { OrderHistoryService } from './service/order-history.service';
import { OrderMoneyService } from './service/order-money.service';
import { OrderPaymentService } from './service/order-payment.service';
import { OrderRefundService } from './service/order-refund.service';
import { OrderService } from './service/order.service';
import { OrderStockService } from './service/order-stock.service';
import { AffiliateService } from './service/affiliate.service';
import { OrderWalletService } from './service/order-wallet.service';
import { OrderWorkerService } from './service/order-worker.service';
import { ReturnService } from './service/return.service';
import { ShippingService } from './service/shipping.service';

const imports = [
  MarketItemModule,
  PaymentsModule,
  ProfileModule,
  RealtimeEmitterModule,
  ReferralModule,
  ResaleSaleModule,
  ShopCoreModule,
  StorageModule,
  UserDirectoryModule,
];
const providers = [
  OrderRepository,
  // Đặt hàng và tiền
  OrderCheckoutService,
  OrderHistoryService,
  OrderMoneyService,
  OrderPaymentService,
  OrderRefundService,
  OrderService,
  OrderStockService,
  OrderWalletService,
  AffiliateService,
  HoldExpiryService,
  ReportExpiryService,
  { provide: ORDER_PAYMENT_TARGET, useExisting: OrderPaymentService },
  { provide: SELLER_BALANCE, useExisting: OrderWalletService },
  // Sau khi trả tiền
  DemoService,
  FulfilmentService,
  OrderAdminService,
  ReturnService,
  ShippingService,
];

@Global()
@Module({
  imports,
  controllers: [
    OrderController,
    ShippingController,
    ReturnController,
    OrderAdminController,
    DemoController,
  ],
  providers,
  exports: [ORDER_PAYMENT_TARGET, SELLER_BALANCE],
})
export class OrdersModule {}

@Global()
@Module({
  imports,
  providers: [...providers, OrderWorkerService, FulfilmentWorker, OrderEventsListener],
  exports: [ORDER_PAYMENT_TARGET, SELLER_BALANCE],
})
export class OrdersWorkerModule {}
