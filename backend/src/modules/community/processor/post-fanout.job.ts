/** Hợp đồng job báo bài mới cho người theo dõi. */
import { communityPostPublishedSchema } from '@homecare/shared';
import { defineJob } from '../../../infra/queue';

export const POST_FANOUT_JOB = defineJob({
  queueName: 'community-post-fanout',
  name: 'community.post-fanout',
  schema: communityPostPublishedSchema,
});
