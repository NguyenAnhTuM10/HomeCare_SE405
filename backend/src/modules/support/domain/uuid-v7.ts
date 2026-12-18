/**
 * Layer domain (HC-63): sinh UUID v7 (48 bit thời gian mili giây + ngẫu nhiên) cho khóa ảnh bằng chứng.
 * Ids theo quy ước dự án là UUID v7; Node chưa có hàm dựng sẵn nên tự ghép theo RFC 9562.
 * DisputeService dùng để đặt tên object `disputes/<customerId>/<uuidv7>.jpg`.
 */
import { randomBytes } from 'node:crypto';

export function uuidV7(now: number = Date.now()): string {
  const bytes = randomBytes(16);
  // 6 byte đầu: thời gian Unix mili giây, nhờ đó tên object tăng dần theo giờ tải lên.
  bytes.writeUIntBE(now, 0, 6);
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
