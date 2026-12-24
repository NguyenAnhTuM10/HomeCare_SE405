/** Đăng ký use case và cổng công khai mạng xã hội. */
import { Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { CommunityDirectoryModule } from '../community';
import { UserDirectoryModule } from '../identity';
import { MarketItemModule } from '../market';
import { PeopleModule } from '../people';
import { RealtimeEmitterModule } from '../realtime';
import { ShopCoreModule } from '../shop';
import { DirectService } from './service/direct.service';
import { ReferralService, StoredReferralService } from './service/referral.service';
import { SocialController } from './controller/social.controller';
import { ShowcaseService } from './service/showcase.service';
import { SocialService } from './service/social.service';

/** Phần không có controller, để module đơn hàng dùng được ở cả API lẫn worker. */
@Module({
  imports: [UserDirectoryModule, PeopleModule, CommunityDirectoryModule],
  providers: [{ provide: ReferralService, useClass: StoredReferralService }],
  exports: [ReferralService],
})
export class ReferralModule {}

@Module({
  imports: [
    StorageModule,
    CommunityDirectoryModule,
    RealtimeEmitterModule,
    MarketItemModule,
    ShopCoreModule,
    PeopleModule,
    ReferralModule,
  ],
  controllers: [SocialController],
  providers: [SocialService, ShowcaseService, DirectService],
})
export class SocialModule {}
