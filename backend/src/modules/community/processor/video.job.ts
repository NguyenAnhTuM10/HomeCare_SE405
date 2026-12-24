/** Hợp đồng job chuyển mã video. */
import { z } from 'zod';
import { defineJob } from '../../../infra/queue';

export const videoJobSchema = z.object({ videoId: z.uuid() }).strict();
export const VIDEO_JOB = defineJob({
  queueName: 'community-video',
  name: 'community.video-process',
  schema: videoJobSchema,
});

export const VIDEO_UPLOADED = 'community.video_uploaded';
