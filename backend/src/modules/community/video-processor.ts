/** Worker ffmpeg: làm sạch bản phát và ảnh bìa trước khi đổi trạng thái. */
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { Injectable } from '@nestjs/common';
import { COMMUNITY_VIDEO_MAX_SECONDS } from '@homecare/shared';
import { z } from 'zod';
import type { Job } from 'bullmq';
import { PrismaService } from '../../common/prisma/prisma.service';
import { IdempotentProcessor } from '../../infra/queue';
import { StorageService } from '../../infra/storage';
import { VIDEO_JOB, videoJobSchema } from './video-job';

const execute = promisify(execFile);
const probeOutput = z.object({
  format: z.object({ duration: z.coerce.number().positive() }),
  streams: z
    .array(z.object({ width: z.number().int().positive(), height: z.number().int().positive() }))
    .min(1),
});
const protocols = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm'];
class InvalidVideo extends Error {}

async function run(executable: string, args: string[], timeout: number) {
  try {
    return (
      await execute(executable, args, {
        timeout,
        maxBuffer: 256 * 1024,
        windowsHide: true,
        killSignal: 'SIGKILL',
      })
    ).stdout;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      throw new InvalidVideo(
        'Máy xử lý thiếu ffmpeg hoặc ffprobe. Hãy cài ffmpeg và kiểm tra PATH.',
      );
    throw new InvalidVideo('Không đọc được video hoặc xử lý video quá thời gian cho phép.');
  }
}

async function probe(path: string) {
  const stdout = await run(
    'ffprobe',
    [
      '-v',
      'error',
      ...protocols,
      '-select_streams',
      'V:0',
      '-show_entries',
      'format=duration:stream=width,height',
      '-of',
      'json',
      path,
    ],
    15_000,
  );
  const result = probeOutput.safeParse(JSON.parse(stdout));
  if (!result.success) throw new InvalidVideo('Tệp không có luồng video hợp lệ.');
  const durationSeconds = result.data.format.duration;
  if (durationSeconds > COMMUNITY_VIDEO_MAX_SECONDS)
    throw new InvalidVideo('Video dài quá 60 giây.');
  return { durationSeconds, ...result.data.streams[0] };
}

@Injectable()
export class VideoProcessor extends IdempotentProcessor<typeof videoJobSchema> {
  override readonly concurrency = 1;
  readonly queueName = VIDEO_JOB.queueName;
  readonly schema = videoJobSchema;

  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageService,
  ) {
    super();
  }

  protected async handle({ videoId }: z.output<typeof videoJobSchema>, job: Job) {
    const row = await this.db.communityVideo.findUnique({ where: { id: videoId } });
    if (!row?.sourceKey) return;
    const { sourceKey } = row;
    if (row.status === 'PROCESSING') {
      const dir = await mkdtemp(join(tmpdir(), 'hc-transcode-'));
      const playKey = `community-video/ready/${videoId}.mp4`;
      const posterKey = `community-video/ready/${videoId}.jpg`;
      try {
        const source = join(dir, 'source');
        const video = join(dir, 'play.mp4');
        const poster = join(dir, 'poster.jpg');
        await pipeline(await this.storage.stream(sourceKey), createWriteStream(source));
        await probe(source);
        await run(
          'ffmpeg',
          [
            '-nostdin',
            '-hide_banner',
            '-v',
            'error',
            '-xerror',
            ...protocols,
            '-i',
            source,
            '-map',
            '0:V:0',
            '-map',
            '0:a:0?',
            '-map_metadata',
            '-1',
            '-map_metadata:s',
            '-1',
            '-map_chapters',
            '-1',
            '-vf',
            // Khung 1280x720 xoay theo chiều video, để clip dọc quay bằng điện thoại vẫn nét 720x1280.
            'scale=w=if(gt(iw\\,ih)\\,min(1280\\,iw)\\,min(720\\,iw)):h=if(gt(iw\\,ih)\\,min(720\\,ih)\\,min(1280\\,ih)):force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1',
            '-c:v',
            'libx264',
            // Trần 1,8 Mbps để 4G và wifi yếu vẫn phát liền; khung chính mỗi 2 giây để tua và bắt đầu nhanh.
            '-preset',
            'veryfast',
            '-crf',
            '25',
            '-maxrate',
            '1800k',
            '-bufsize',
            '3600k',
            '-g',
            '60',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '96k',
            '-t',
            '61',
            '-fflags',
            '+bitexact',
            '-movflags',
            '+faststart',
            video,
          ],
          120_000,
        );
        const info = await probe(video);
        await run(
          'ffmpeg',
          [
            '-nostdin',
            '-v',
            'error',
            ...protocols,
            '-i',
            video,
            '-map_metadata',
            '-1',
            '-map_chapters',
            '-1',
            '-frames:v',
            '1',
            '-f',
            'image2',
            '-update',
            '1',
            poster,
          ],
          15_000,
        );
        await this.storage.putFile(playKey, 'video/mp4', video);
        await this.storage.putFile(posterKey, 'image/jpeg', poster);
        const ready = await this.db.communityVideo.updateMany({
          where: { id: videoId, status: 'PROCESSING', sourceKey },
          data: { status: 'READY', playKey, posterKey, ...info },
        });
        if (!ready.count) {
          const current = await this.db.communityVideo.findUnique({
            where: { id: videoId },
            select: { status: true },
          });
          if (current?.status !== 'READY')
            await Promise.all([this.storage.remove(playKey), this.storage.remove(posterKey)]);
        }
      } catch (error) {
        const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        if (!(error instanceof InvalidVideo) && !lastAttempt) throw error;
        await this.db.communityVideo.updateMany({
          where: { id: videoId, status: 'PROCESSING', sourceKey },
          data: {
            status: 'FAILED',
            failReason:
              error instanceof InvalidVideo
                ? error.message
                : 'Lỗi lưu trữ khi xử lý video. Vui lòng tải lại.',
          },
        });
        if (!(error instanceof InvalidVideo)) {
          await Promise.allSettled([this.storage.remove(playKey), this.storage.remove(posterKey)]);
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    // Giữ khóa bản gốc cho lần retry nếu kho chưa xóa được.
    await this.storage.remove(sourceKey);
    await this.db.communityVideo.updateMany({
      where: { id: videoId, sourceKey },
      data: { sourceKey: null },
    });
  }
}
