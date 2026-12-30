/** Phần worker của việc báo bài mới: listener nghe sự kiện và processor gửi tin. */
import { Module } from '@nestjs/common';
import { QueueModule } from '../../infra/queue';
import { NotificationsWorkerModule } from '../notifications';
import { PeopleModule } from '../people';
import { CommunityPublishModule } from './community-publish.module';
import { PostPublishedListener } from './listener/post-published.listener';
import { POST_FANOUT_JOB } from './processor/post-fanout.job';
import { PostFanoutProcessor } from './processor/post-fanout.processor';

@Module({
  imports: [
    CommunityPublishModule,
    PeopleModule,
    NotificationsWorkerModule,
    QueueModule.registerQueue({ name: POST_FANOUT_JOB.queueName }),
  ],
  providers: [PostPublishedListener, PostFanoutProcessor],
})
export class CommunityPostWorkerModule {}
