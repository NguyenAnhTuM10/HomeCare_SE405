import { AdminDispatchController, DispatchController, DispatchHandler } from './modules/dispatch';
import { BookingModule } from './modules/booking';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { TerminusModule } from '@nestjs/terminus';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import Redis from 'ioredis';
import { ZodValidationPipe } from 'nestjs-zod';
import { AppConfig } from './common/config/app-config';
import { CoreModule } from './common/core.module';
import { HealthController } from './common/health/health.controller';
import { AllExceptionsFilter } from './common/http/all-exceptions.filter';
import { IdempotencyInterceptor } from './common/http/idempotency';
import { MetricsController } from './common/metrics/metrics';
import { REDIS } from './infra/redis/redis.module';
import { AssistantModule } from './modules/assistant';
import { AuditLogModule } from './modules/audit-log';
import { CatalogModule } from './modules/catalog';
import { CommunityModule } from './modules/community';
import { DemoModule } from './modules/demo';
import { IdentityModule, JwtAuthGuard, RolesGuard } from './modules/identity';
import { NotificationsModule } from './modules/notifications';
import { PaymentsModule } from './modules/payments';
import { KpiModule } from './modules/kpi';
import { ProfileModule } from './modules/profile';
import { HomeOverviewModule } from './modules/profile/home-overview.module';
import { RecommendationModule } from './modules/recommendation';
import { QueueDemoModule } from './modules/queue-demo';
import { RealtimeModule } from './modules/realtime';
import { TechnicianModule } from './modules/technician';
import { SupportModule } from './modules/support';
import { ResaleModule } from './modules/resale';
import { ShopModule } from './modules/shop';
import { MarketModule } from './modules/market';
import { SocialModule } from './modules/social';
import { OrdersModule } from './modules/orders';
import { WalletAdminModule } from './modules/wallet';

/**
 * Root module for the `api` role (HTTP + WebSocket, sits behind the load balancer).
 * Business modules are added to `imports` as each owner builds them:
 *   ProfileModule (TV1), CatalogModule/BookingModule/DispatchModule (TV2),
 *   TechnicianModule/TrackingModule (TV4).
 * HC-36: PaymentsModule phục vụ checkout và IPN; luồng hết hạn thuộc WorkerModule.
 */
@Module({
  imports: [
    CoreModule,
    TerminusModule,
    ThrottlerModule.forRootAsync({
      inject: [AppConfig, REDIS],
      useFactory: (config: AppConfig, redis: Redis) => ({
        // Redis storage -> limits are shared by all API replicas behind the load balancer
        storage: new ThrottlerStorageRedisService(redis),
        throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
        skipIf: () => !config.isProduction && config.get('THROTTLE_DISABLED'),
      }),
    }),
    BookingModule,
    PaymentsModule,
    IdentityModule,
    CatalogModule,
    RealtimeModule,
    // Producer side only: the Worker is never started in the api role
    QueueDemoModule,
    TechnicianModule,
    SupportModule,
    ResaleModule,
    // Cộng đồng: bài viết, bình luận, báo cáo của khách và KTV; admin ẩn bài.
    CommunityModule,
    // Chợ nhà cửa: gian hàng, chợ chung và mạng xã hội (docs/specs/market.md).
    ShopModule,
    MarketModule,
    SocialModule,
    OrdersModule,
    // Admin duyệt rút tiền từ Ví.
    WalletAdminModule,
    // HC-21: hồ sơ, địa chỉ có toạ độ, phương thức thanh toán và port địa chỉ cho booking.
    ProfileModule,
    HomeOverviewModule,
    KpiModule,
    // HC-43: gợi ý theo ngữ cảnh (đọc profile/booking/catalog/technician qua service công khai).
    RecommendationModule,
    // HC-69: admin xem và lọc audit log.
    AuditLogModule,
    NotificationsModule,
    AssistantModule,
    DemoModule,
  ],
  controllers: [AdminDispatchController, DispatchController, HealthController, MetricsController],
  providers: [
    DispatchHandler,
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Order matters: rate limit -> authenticate -> authorize
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // Đăng ký interceptor idempotency TOÀN CỤC; nó chỉ hoạt động trên route có @Idempotent(scope).
    // Chạy sau các Guard nên đã có req.user để gắn key theo user.
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule {}
