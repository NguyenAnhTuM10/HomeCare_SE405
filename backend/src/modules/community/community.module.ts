/**
 * Layer module Cộng đồng (docs/specs/community.md): khai báo controller, service và repository.
 * CommunityDirectoryModule là phần đọc bài cho mạng xã hội và đơn hàng, chạy được ở cả API lẫn worker.
 */
import { Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { MarketItemModule } from '../market';
import { PeopleModule } from '../people';
import { CommunityVideoModule } from './community-video.module';
import { CommunityFeedRepository } from './repository/community-feed.repository';
import { CommunityPublishModule } from './community-publish.module';
import { CommunityModerationRepository } from './repository/community-moderation.repository';
import { CommunityRepository } from './repository/community.repository';
import { CommunityAccessService } from './service/community-access.service';
import { CommunityCommentService } from './service/community-comment.service';
import { CommunityDirectoryService } from './service/community-directory.service';
import { CommunityModerationService } from './service/community-moderation.service';
import { CommunityPresenter } from './service/community-presenter.service';
import { CommunityFeedService } from './service/community-feed.service';
import { CommunityScreeningService } from './service/community-screening.service';
import { AdminCommunityController, CommunityController } from './controller/community.controller';
import { CommunityPhotoService } from './service/community-photo.service';
import { CommunityService } from './service/community.service';

@Module({
  providers: [CommunityRepository, CommunityDirectoryService],
  exports: [CommunityRepository, CommunityDirectoryService],
})
export class CommunityDirectoryModule {}

@Module({
  imports: [
    StorageModule,
    PeopleModule,
    MarketItemModule,
    CommunityVideoModule,
    CommunityDirectoryModule,
    CommunityPublishModule,
  ],
  controllers: [CommunityController, AdminCommunityController],
  providers: [
    CommunityAccessService,
    CommunityCommentService,
    CommunityFeedRepository,
    CommunityFeedService,
    CommunityModerationRepository,
    CommunityModerationService,
    CommunityPhotoService,
    CommunityPresenter,
    CommunityScreeningService,
    CommunityService,
  ],
})
export class CommunityModule {}
