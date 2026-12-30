/** Đăng ký use case và cổng công khai mạng xã hội. */
import { Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { CommunityDirectoryModule } from '../community';
import { UserDirectoryModule } from '../identity';
import { MarketItemModule } from '../market';
import { PeopleModule } from '../people';
import { RealtimeEmitterModule } from '../realtime';
import { ShopCoreModule } from '../shop';
import { SocialController } from './controller/social.controller';
import { DirectKeyRepository } from './repository/direct-key.repository';
import { DirectRepository } from './repository/direct.repository';
import { ReferralRepository } from './repository/referral.repository';
import { ShowcaseRepository } from './repository/showcase.repository';
import { DirectKeyService } from './service/direct-key.service';
import { DirectService } from './service/direct.service';
import { ReferralService, StoredReferralService } from './service/referral.service';
import { ShowcaseService } from './service/showcase.service';
import { SocialService } from './service/social.service';

/** Phần không có controller, để module đơn hàng dùng được ở cả API lẫn worker. */
@Module({
  imports: [UserDirectoryModule, PeopleModule, CommunityDirectoryModule],
  providers: [
    ReferralRepository,
    ShowcaseRepository,
    { provide: ReferralService, useClass: StoredReferralService },
  ],
  // Repository chỉ để SocialModule dùng lại; index.ts không công bố ra ngoài module.
  exports: [ReferralRepository, ShowcaseRepository, ReferralService],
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
  providers: [
    DirectRepository,
    DirectKeyRepository,
    SocialService,
    ShowcaseService,
    DirectService,
    DirectKeyService,
  ],
})
export class SocialModule {}
