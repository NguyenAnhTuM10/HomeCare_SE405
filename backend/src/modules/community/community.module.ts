/**
 * Layer module Cộng đồng (docs/specs/community.md): khai báo controller, service và repository.
 * Khung đợt 1: phần C thêm controller và provider vào đây.
 */
import { Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { MarketItemModule } from '../market';
import { PeopleModule } from '../people';
import { CommunityVideoModule } from './community-video.module';
import { CommunityDirectoryModule } from './community-directory.module';
import { AdminCommunityController, CommunityController } from './controller/community.controller';
import { CommunityPhotoService } from './service/community-photo.service';
import { CommunityService } from './service/community.service';

@Module({
  imports: [
    StorageModule,
    PeopleModule,
    MarketItemModule,
    CommunityVideoModule,
    CommunityDirectoryModule,
  ],
  controllers: [CommunityController, AdminCommunityController],
  providers: [CommunityPhotoService, CommunityService],
})
export class CommunityModule {}
