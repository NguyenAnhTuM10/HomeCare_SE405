/**
 * Luật thuần Cộng đồng (spec §2–3): che liên hệ, rút gọn tên và mã hóa mốc phân trang.
 * Mapper và repository dùng chung cách tách photoId từ khóa ảnh đã xác thực.
 */
import { z } from 'zod';
import {
  findPhoneSpans,
  normalizeContactText,
  replaceMergedSpans,
} from '../../../common/text/phone-spans';

const redaction = '[đã che số điện thoại]';
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const positionSchema = z.tuple([z.iso.datetime({ precision: 3 }), z.uuid()]);

export function maskCommunityText(input: string): string {
  const normalized = normalizeContactText(input);
  return replaceMergedSpans(normalized, findPhoneSpans(normalized, 'inspection'), redaction);
}

export function authorLabel(name: string | undefined, isTechnician: boolean) {
  // Bỏ từ chứa @: người đặt email vào tên không được biến tên hiển thị thành cách liên lạc riêng.
  const plain = (name ?? '').split(/\s+/u).filter((word) => !word.includes('@'));
  const masked = maskCommunityText(plain.join(' ')).trim();
  // Che trên tên đầy đủ trước khi tách từ để không bỏ sót số có dấu cách.
  const safe = isTechnician ? masked : masked.replaceAll(redaction, ' ').trim();
  if (!safe) return 'Thành viên HomeCare';
  if (isTechnician) return safe;
  const parts = safe.split(/\s+/u);
  return parts.length === 1 ? safe : `${parts.at(-1)} ${[...parts[0]][0].toLocaleUpperCase('vi')}.`;
}

export function communityPhotoId(key: string): string {
  return key.slice(key.lastIndexOf('/') + 1, -4);
}

export function ownsCommunityPhoto(userId: string, key: string): boolean {
  const id = communityPhotoId(key);
  return uuidV4.test(id) && key === `community/${userId}/${id}.jpg`;
}

export type Position = { createdAt: Date; id: string };

export function encodeCursor({ createdAt, id }: Position): string {
  return Buffer.from(JSON.stringify([createdAt.toISOString(), id])).toString('base64url');
}

export function decodeCursor(cursor: string): Position | null {
  const bytes = Buffer.from(cursor, 'base64url');
  if (bytes.toString('base64url') !== cursor) return null;
  try {
    const parsed = positionSchema.safeParse(JSON.parse(bytes.toString('utf8')));
    if (!parsed.success) return null;
    const [at, id] = parsed.data;
    return { createdAt: new Date(at), id };
  } catch {
    return null;
  }
}
