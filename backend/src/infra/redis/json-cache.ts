/**
 * Bộ nhớ đệm theo kiểu cache-aside, dùng chung cho các dữ liệu đọc rất nhiều mà hiếm khi đổi.
 * - Đọc theo lô: có sẵn trong Redis thì dùng, thiếu id nào mới hỏi nguồn đúng id đó rồi nhớ lại.
 * - Redis chỉ là phần tăng tốc: Redis lỗi thì chạy thẳng vào nguồn, người dùng không thấy lỗi.
 * - Mọi mục đều có hạn. Nơi ghi dữ liệu gọi `forget` để người khác thấy ngay; sót một chỗ thì cũng chỉ cũ tới hết hạn.
 * Không dùng cho giá, tồn kho, số dư hay quyền: các thứ đó luôn đọc từ database.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS } from './redis.token';

export type CacheSpace = {
  /** Tên vùng kèm phiên bản, ví dụ `people:v1`. Đổi cấu trúc dữ liệu thì tăng phiên bản. */
  name: string;
  ttlSeconds: number;
};

@Injectable()
export class JsonCache {
  private readonly logger = new Logger(JsonCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async many<T>(
    space: CacheSpace,
    ids: readonly string[],
    load: (missing: string[]) => Promise<Map<string, T>>,
  ): Promise<Map<string, T>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const found = await this.read<T>(space, unique);
    const missing = unique.filter((id) => !found.has(id));
    if (!missing.length) return found;
    const loaded = await load(missing);
    await this.write(space, loaded);
    for (const [id, value] of loaded) found.set(id, value);
    return found;
  }

  async forget(space: CacheSpace, ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    await this.redis
      .del(ids.map((id) => this.key(space, id)))
      .catch((error: unknown) => this.warn('xóa', error));
  }

  private key({ name }: CacheSpace, id: string) {
    return `cache:${name}:${id}`;
  }

  private async read<T>(space: CacheSpace, ids: string[]): Promise<Map<string, T>> {
    try {
      const rows = await this.redis.mget(ids.map((id) => this.key(space, id)));
      return new Map(
        rows.flatMap((row, index) =>
          row === null ? [] : [[ids[index], JSON.parse(row) as T] as const],
        ),
      );
    } catch (error) {
      this.warn('đọc', error);
      return new Map();
    }
  }

  private async write<T>(space: CacheSpace, entries: Map<string, T>) {
    if (!entries.size) return;
    const batch = this.redis.pipeline();
    for (const [id, value] of entries)
      batch.set(this.key(space, id), JSON.stringify(value), 'EX', space.ttlSeconds);
    await batch.exec().catch((error: unknown) => this.warn('ghi', error));
  }

  private warn(action: string, error: unknown) {
    this.logger.warn(
      `Không ${action} được bộ nhớ đệm: ${error instanceof Error ? error.message : 'lỗi lạ'}`,
    );
  }
}
