/** Worker chuyển mã: làm sạch bản phát và ảnh bìa trước khi cho người khác xem. */
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Injectable } from '@nestjs/common';
import type { Job } from 'bullmq';
import type { z } from 'zod';
import { IdempotentProcessor } from '../../../infra/queue';
import { StorageService } from '../../../infra/storage';
import { CommunityVideoRepository } from '../repository/community-video.repository';
import { CommunityPublishService } from '../service/community-publish.service';
import { extractPoster, InvalidVideo, probe, transcode } from './ffmpeg';
import { VIDEO_JOB, videoJobSchema } from './video.job';

@Injectable()
export class VideoProcessor extends IdempotentProcessor<typeof videoJobSchema> {
  override readonly concurrency = 1;
  readonly queueName = VIDEO_JOB.queueName;
  readonly schema = videoJobSchema;

  constructor(
    private readonly videos: CommunityVideoRepository,
    private readonly storage: StorageService,
    private readonly publisher: CommunityPublishService,
  ) {
    super();
  }

  protected async handle({ videoId }: z.output<typeof videoJobSchema>, job: Job) {
    const row = await this.videos.find(videoId);
    if (!row?.sourceKey) return;
    if (row.status === 'PROCESSING') await this.prepare(videoId, row.sourceKey, job);
    // Giữ khóa bản gốc cho lần retry nếu kho chưa xóa được.
    await this.storage.remove(row.sourceKey);
    await this.videos.forgetSource(videoId, row.sourceKey);
  }

  private async prepare(videoId: string, sourceKey: string, job: Job) {
    const playKey = `community-video/ready/${videoId}.mp4`;
    const posterKey = `community-video/ready/${videoId}.jpg`;
    const dir = await mkdtemp(join(tmpdir(), 'hc-transcode-'));
    try {
      const info = await this.convert(dir, sourceKey, { playKey, posterKey });
      const saved = await this.publisher.markVideoReady(videoId, sourceKey, {
        playKey,
        posterKey,
        ...info,
      });
      // Không còn ở PROCESSING: worker khác đã xong thì giữ tệp, còn lại là video hỏng nên dọn tệp.
      if (!saved && (await this.videos.find(videoId))?.status !== 'READY')
        await Promise.all([this.storage.remove(playKey), this.storage.remove(posterKey)]);
    } catch (error) {
      const broken = error instanceof InvalidVideo;
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      if (!broken && !lastAttempt) throw error;
      await this.videos.markFailed(
        videoId,
        sourceKey,
        broken ? error.message : 'Lỗi lưu trữ khi xử lý video. Vui lòng tải lại.',
      );
      if (!broken)
        await Promise.allSettled([this.storage.remove(playKey), this.storage.remove(posterKey)]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async convert(
    dir: string,
    sourceKey: string,
    { playKey, posterKey }: { playKey: string; posterKey: string },
  ) {
    const [source, video, poster] = ['source', 'play.mp4', 'poster.jpg'].map((name) =>
      join(dir, name),
    );
    await pipeline(await this.storage.stream(sourceKey), createWriteStream(source));
    await probe(source);
    await transcode(source, video);
    const info = await probe(video);
    await extractPoster(video, poster);
    await this.storage.putFile(playKey, 'video/mp4', video);
    await this.storage.putFile(posterKey, 'image/jpeg', poster);
    return info;
  }
}
