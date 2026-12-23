/**
 * Layer domain: mã hóa khóa phân trang của chợ theo spec §7.
 * Service dùng cả thời điểm chính xác đến mili giây và id để nối hai trang.
 */
import { z } from 'zod';

const cursorSchema = z.tuple([z.iso.datetime({ precision: 3 }), z.uuid()]);

export function encodeMarketCursor(publishedAt: string, id: string): string {
  return Buffer.from(JSON.stringify([publishedAt, id])).toString('base64url');
}

export function decodeMarketCursor(cursor: string) {
  // Buffer chấp nhận ký tự thừa khi giải mã; đối chiếu lại để chỉ nhận dạng chuẩn.
  const bytes = Buffer.from(cursor, 'base64url');
  if (bytes.toString('base64url') !== cursor) return null;
  try {
    const result = cursorSchema.safeParse(JSON.parse(bytes.toString('utf8')));
    if (!result.success) return null;
    const [timestamp, id] = result.data;
    return { publishedAt: new Date(timestamp), id };
  } catch {
    return null;
  }
}
