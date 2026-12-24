/**
 * Layer module Cộng đồng (docs/specs/community.md): khai báo controller, service và repository.
 * Khung đợt 1: phần C thêm controller và provider vào đây.
 */
import { Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { UserDirectoryModule } from '../identity';
import { AdminCommunityController, CommunityController } from './controller/community.controller';
import { CommunityRepository } from './repository/community.repository';
import { CommunityPhotoService } from './service/community-photo.service';
import { CommunityService } from './service/community.service';

@Module({
  imports: [StorageModule, UserDirectoryModule],
  controllers: [CommunityController, AdminCommunityController],
  providers: [CommunityRepository, CommunityPhotoService, CommunityService],
})
export class CommunityModule {}
