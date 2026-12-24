/** Upload ở API, listener và processor ở worker. */
import { Module } from '@nestjs/common';
import { QueueModule } from '../../infra/queue';
import { StorageModule } from '../../infra/storage';
import { CommunityVideoController } from './controller/community-video.controller';
import { CommunityVideoService } from './service/community-video.service';
import { VIDEO_JOB } from './video-job';
import { VideoListener } from './video.listener';
import { VideoProcessor } from './video-processor';

@Module({
  imports: [StorageModule],
  controllers: [CommunityVideoController],
  providers: [CommunityVideoService],
  exports: [CommunityVideoService],
})
export class CommunityVideoModule {}

@Module({
  imports: [StorageModule, QueueModule.registerQueue({ name: VIDEO_JOB.queueName })],
  providers: [VideoListener, VideoProcessor],
})
export class CommunityVideoWorkerModule {}
