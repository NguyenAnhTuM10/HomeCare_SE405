/** Phần phát bài, dùng ở cả API (đăng, duyệt) lẫn worker (video xong). */
import { Module } from '@nestjs/common';
import { CommunityPublishRepository } from './repository/community-publish.repository';
import { CommunityVideoRepository } from './repository/community-video.repository';
import { CommunityPublishService } from './service/community-publish.service';

@Module({
  providers: [CommunityPublishRepository, CommunityVideoRepository, CommunityPublishService],
  exports: [CommunityPublishRepository, CommunityPublishService],
})
export class CommunityPublishModule {}
