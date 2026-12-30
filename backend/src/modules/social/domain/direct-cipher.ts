/** Domain (thuần): luật nội dung mã hóa đầu cuối của tin nhắn riêng (docs/specs/direct-e2ee.md). */
import { createHash } from 'node:crypto';

/** `keyId` do server tự tính, không nhận từ app: 16 ký tự hex đầu của SHA-256(khóa công khai). */
export const keyIdOf = (publicKey: Buffer) =>
  createHash('sha256').update(publicKey).digest('hex').slice(0, 16);

/** Chỉ nhận đúng 32 byte, viết chuẩn base64url, khác toàn 0 (khóa 0 cho bí mật chung đoán được). */
export function parsePublicKey(value: string): Buffer | undefined {
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== 32 || bytes.toString('base64url') !== value) return undefined;
  return bytes.some((byte) => byte !== 0) ? bytes : undefined;
}

export type ContentFacts = {
  shop: boolean;
  hasBody: boolean;
  cipher?: { senderKeyId: string; recipientKeyId: string };
  /** Khóa hiện hành, `undefined` là người đó chưa đăng ký khóa. */
  senderKeyId?: string;
  recipientKeyId?: string;
};

export type ContentRefusal = 'SHOP_CIPHER' | 'KEY_CHANGED' | 'ENCRYPTION_REQUIRED';

export function contentRefusal(facts: ContentFacts): ContentRefusal | undefined {
  const { shop, hasBody, cipher, senderKeyId, recipientKeyId } = facts;
  // Cuộc với gian hàng phải đọc được khi xử lý khiếu nại mua bán.
  if (shop) return cipher ? 'SHOP_CIPHER' : undefined;
  if (cipher)
    return cipher.senderKeyId === senderKeyId && cipher.recipientKeyId === recipientKeyId
      ? undefined
      : 'KEY_CHANGED';
  // Đã mã hóa được thì không nhận chữ thường nữa; tin chỉ kèm món hay bài viết không có chữ để lộ.
  return hasBody && senderKeyId && recipientKeyId ? 'ENCRYPTION_REQUIRED' : undefined;
}
