/** Upload ở API, listener và processor ở worker. */
import { Module } from '@nestjs/common';
import { QueueModule } from '../../infra/queue';
import { StorageModule } from '../../infra/storage';
import { CommunityVideoController } from './controller/community-video.controller';
import { CommunityVideoService } from './service/community-video.service';
import { VideoListener } from './listener/video.listener';
import { VIDEO_JOB } from './processor/video.job';
import { VideoProcessor } from './processor/video.processor';
import { CommunityVideoRepository } from './repository/community-video.repository';
import { CommunityPublishModule } from './community-publish.module';

@Module({
  imports: [StorageModule],
  controllers: [CommunityVideoController],
  providers: [CommunityVideoRepository, CommunityVideoService],
  exports: [CommunityVideoService],
})
export class CommunityVideoModule {}

@Module({
  imports: [
    StorageModule,
    CommunityPublishModule,
    QueueModule.registerQueue({ name: VIDEO_JOB.queueName }),
  ],
  providers: [CommunityVideoRepository, VideoListener, VideoProcessor],
})
export class CommunityVideoWorkerModule {}
