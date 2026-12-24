/** Lưu video gốc bằng stream, ký và kiểm quyền đọc bản đã chuyển mã. */
import { tmpdir } from 'node:os';
import { resolve, sep } from 'node:path';
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { Injectable } from '@nestjs/common';
import {
  COMMUNITY_VIDEO_MAX_BYTES,
  communityVideoSchema,
  type CommunityVideo as VideoDto,
} from '@homecare/shared';
import { AppConfig } from '../../../common/config/app-config';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { CommunityVideo } from '../../../generated/prisma/client';
import { StorageService } from '../../../infra/storage';
import { byteRange } from '../domain/video-policy';
import { VIDEO_UPLOADED } from '../video-job';

export const invalidVideo = () =>
  new AppException('COMMUNITY_VIDEO_INVALID', 'Video không hợp lệ hoặc chưa sẵn sàng để đăng', 400);
const missing = () => AppException.notFound('Không tìm thấy video');
const hour = 3_600_000;
const SIZES_MAX = 1000;

/** Multer tự đặt tên file trong thư mục tạm; kiểm lại để không bao giờ đọc hay xóa file ở nơi khác. */
function insideTemp(path: string) {
  const full = resolve(path);
  if (!full.startsWith(resolve(tmpdir()) + sep)) throw invalidVideo();
  return full;
}

@Injectable()
export class CommunityVideoService {
  // Bản nhớ riêng của từng tiến trình, mất thì hỏi lại kho nên không cần chia sẻ giữa các replica.
  private readonly sizes = new Map<string, number>();

  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageService,
    private readonly config: AppConfig,
    private readonly outbox: OutboxService,
  ) {}

  async upload(ownerId: string, file?: { path: string; size: number }) {
    if (!file) throw invalidVideo();
    const path = insideTemp(file.path);
    const sourceKey = `community-video/source/${randomUUID()}`;
    try {
      if (!file.size || file.size > COMMUNITY_VIDEO_MAX_BYTES) throw invalidVideo();
      await this.storage.putFile(sourceKey, 'application/octet-stream', path);
      const row = await this.db
        .$transaction(async (tx) => {
          const video = await tx.communityVideo.create({ data: { ownerId, sourceKey } });
          await this.outbox.enqueue(tx, {
            type: VIDEO_UPLOADED,
            aggregateType: 'community_video',
            aggregateId: video.id,
            payload: { videoId: video.id },
          });
          return video;
        })
        .catch(async (error) => {
          await this.storage.remove(sourceKey);
          throw error;
        });
      return { videoId: row.id, status: row.status };
    } finally {
      await unlink(path);
    }
  }

  async status(ownerId: string, id: string) {
    const row = await this.db.communityVideo.findFirst({ where: { id, ownerId } });
    if (!row) throw missing();
    return {
      videoId: row.id,
      status: row.status,
      ...(row.failReason ? { failReason: row.failReason } : {}),
    };
  }

  async assertAttachable(ownerId: string, id: string, tx: DbClient) {
    const video = await tx.communityVideo.findFirst({
      where: { id, ownerId, status: { in: ['PROCESSING', 'READY'] }, post: null },
      select: { id: true },
    });
    if (!video) throw invalidVideo();
  }

  present(row: CommunityVideo, postId?: string): VideoDto {
    // Làm tròn lên đầu giờ: trong cùng một giờ mọi lần tải bảng tin đều ra đúng một đường dẫn, máy người xem nhớ được
    // video đã tải và trình phát không phải dựng lại. Đường dẫn sống từ một tới hai giờ.
    const expires = Math.ceil(Date.now() / hour + 1) * hour;
    const path = (asset: string) =>
      postId && row.status === 'READY'
        ? `/community/video-media/${postId}/${asset}?expires=${expires}&signature=${this.sign(postId, asset, expires)}`
        : null;
    return communityVideoSchema.parse({
      status: row.status,
      path: path('play'),
      posterPath: path('poster'),
      durationSeconds: row.durationSeconds,
      width: row.width,
      height: row.height,
    });
  }

  /** Tệp đã xử lý xong không bao giờ đổi nên nhớ kích thước, đỡ một lượt hỏi kho cho mỗi đoạn video. */
  private async sizeOf(key: string) {
    const known = this.sizes.get(key);
    if (known) return known;
    const object = await this.storage.head(key);
    if (!object) throw missing();
    if (this.sizes.size >= SIZES_MAX) this.sizes.clear();
    this.sizes.set(key, object.size);
    return object.size;
  }

  private sign(id: string, asset: string, expires: number) {
    return createHmac('sha256', this.config.get('JWT_ACCESS_SECRET'))
      .update(JSON.stringify(['community-video', id, asset, expires]))
      .digest('hex');
  }

  async media(id: string, asset: string, expires: number, signature: string, header?: string) {
    if (asset !== 'play' && asset !== 'poster') throw missing();
    if (
      !Number.isSafeInteger(expires) ||
      expires <= Date.now() ||
      typeof signature !== 'string' ||
      !/^[a-f\d]{64}$/.test(signature) ||
      !timingSafeEqual(
        Buffer.from(signature, 'hex'),
        Buffer.from(this.sign(id, asset, expires), 'hex'),
      )
    )
      throw missing();
    const post = await this.db.communityPost.findFirst({
      where: { id, deletedAt: null, hiddenAt: null, video: { status: 'READY' } },
      include: { video: true },
    });
    const key = asset === 'play' ? post?.video?.playKey : post?.video?.posterKey;
    if (!key) throw missing();
    const size = await this.sizeOf(key);
    const range = header && asset === 'play' ? byteRange(header, size) : undefined;
    if (range === null) return { size, invalidRange: true } as const;
    const stream = await this.storage.stream(
      key,
      range ? `bytes=${range.start}-${range.end}` : undefined,
    );
    return {
      size,
      maxAge: Math.floor((expires - Date.now()) / 1000),
      stream,
      range,
      type: asset === 'play' ? 'video/mp4' : 'image/jpeg',
      invalidRange: false,
    } as const;
  }
}
