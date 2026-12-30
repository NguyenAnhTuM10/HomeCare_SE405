/**
 * Danh sách xếp hạng riêng cho từng người, dùng chung cho Chợ và bảng tin Cộng đồng. Trang đầu tính thứ tự rồi chụp vào
 * Redis; các trang sau cắt tiếp từ bản chụp nên cuộn không lặp, không nhảy dù sở thích vừa đổi. Bản chụp chỉ có mã và
 * lý do; nơi gọi luôn đọc lại nội dung và quyền xem từ database. Redis hỏng hoặc hết hạn thì tính lại.
 */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../../common/http/app.exception';
import { JsonCache, type CacheSpace } from './json-cache';

const cursorSchema = z.tuple([z.uuid(), z.number().int().min(1).max(1000)]);

@Injectable()
export class RankedFeed {
  constructor(private readonly cache: JsonCache) {}

  /** `owner` phải có id người xem và bộ lọc, để con trỏ của người khác không mở được danh sách này. */
  async slice<T>(
    space: CacheSpace,
    owner: string,
    { cursor, limit }: { cursor?: string; limit: number },
    rank: () => Promise<T[]>,
  ): Promise<{ items: T[]; nextCursor: string | null }> {
    const [feedId, start] = cursor ? decode(cursor) : [randomUUID(), 0];
    const key = `${owner}:${feedId}`;
    const ranked = (
      await this.cache.many(space, [key], async () => new Map([[key, await rank()]]))
    ).get(key)!;
    const end = start + limit;
    return {
      items: ranked.slice(start, end),
      nextCursor: end < ranked.length ? encode(feedId, end) : null,
    };
  }
}

const encode = (feedId: string, offset: number) =>
  Buffer.from(JSON.stringify([feedId, offset])).toString('base64url');

function decode(cursor: string): [string, number] {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
  } catch {
    throw new AppException('VALIDATION_FAILED', 'Con trỏ phân trang không hợp lệ', 400);
  }
}
