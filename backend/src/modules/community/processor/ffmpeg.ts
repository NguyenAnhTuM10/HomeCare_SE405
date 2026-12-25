/** Gọi ffmpeg và ffprobe. Chỉ mở tệp trên máy và ba kiểu tệp video, để video lạ không kéo được dữ liệu từ nơi khác. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { COMMUNITY_VIDEO_MAX_SECONDS } from '@homecare/shared';
import { z } from 'zod';

const execute = promisify(execFile);
const probeOutput = z.object({
  format: z.object({ duration: z.coerce.number().positive() }),
  streams: z
    .array(z.object({ width: z.number().int().positive(), height: z.number().int().positive() }))
    .min(1),
});
const protocols = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm'];
/** Lỗi do chính tệp video; thử lại cũng không được nên báo ngay cho người đăng. */
export class InvalidVideo extends Error {}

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

/** Đọc thời lượng và khung hình; từ chối tệp không phải video hoặc dài quá 60 giây. */
export async function probe(path: string) {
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

/** Bản phát gọn cho điện thoại, bỏ hết metadata vì có thể chứa vị trí quay. */
export async function transcode(source: string, video: string) {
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
}

/** Ảnh bìa là khung hình đầu tiên. */
export async function extractPoster(video: string, poster: string) {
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
}
