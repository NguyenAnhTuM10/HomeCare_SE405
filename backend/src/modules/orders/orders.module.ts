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
import { WalletModule } from '../wallet';
import { DemoController } from './controller/demo.controller';
import { OrderAdminController } from './controller/order-admin.controller';
import { OrderController } from './controller/order.controller';
import { ReturnController } from './controller/return.controller';
import { ShippingController } from './controller/shipping.controller';
import { OrderEventsListener } from './listener/order-events.listener';
import { FulfilmentWorker } from './processor/fulfilment-worker';
import { OrderWorkerService } from './processor/order-worker.service';
import { CartRepository } from './repository/cart.repository';
import { CommissionRepository } from './repository/commission.repository';
import { FulfilmentRepository } from './repository/fulfilment.repository';
import { OrderLedgerRepository } from './repository/order-ledger.repository';
import { OrderPaymentRepository } from './repository/order-payment.repository';
import { OrderRepository } from './repository/order.repository';
import { AffiliateService } from './service/affiliate.service';
import { CartService } from './service/cart.service';
import { DemoService } from './service/demo.service';
import { FulfilmentService } from './service/fulfilment.service';
import { OrderAdminService } from './service/order-admin.service';
import { OrderCheckoutService } from './service/order-checkout.service';
import { HoldExpiryService, ReportExpiryService } from './service/order-expiry.service';
import { OrderHistoryService } from './service/order-history.service';
import { OrderMoneyService } from './service/order-money.service';
import { OrderPaymentService } from './service/order-payment.service';
import { OrderRefundService } from './service/order-refund.service';
import { OrderService } from './service/order.service';
import { OrderStockService } from './service/order-stock.service';
import { OrderWalletService } from './service/order-wallet.service';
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
  WalletModule,
];
const providers = [
  CartRepository,
  CommissionRepository,
  FulfilmentRepository,
  OrderLedgerRepository,
  OrderPaymentRepository,
  OrderRepository,
  // Đặt hàng và tiền
  CartService,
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
