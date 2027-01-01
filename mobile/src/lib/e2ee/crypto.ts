/**
 * Lớp thuần: mật mã của tin nhắn riêng (docs/specs/direct-e2ee.md). X25519 + HKDF-SHA256 + XChaCha20-Poly1305.
 * Không import React, API hay SecureStore; số ngẫu nhiên do nơi gọi đưa vào.
 */
import type { DirectCipher } from '@homecare/shared';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export type RandomBytes = (length: number) => Uint8Array;
export type KeyPair = { secretKey: Uint8Array; publicKey: Uint8Array };
/** Những gì gắn chặt một tin vào đúng cuộc, đúng lần gửi, đúng người gửi. */
export type MessageContext = {
  threadId: string;
  clientMessageId: string;
  senderPublicId: string;
};
type KeyIds = { senderKeyId: string; recipientKeyId: string };

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toBase64Url(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = Math.min(4, Math.ceil(((bytes.length - i) * 8) / 6));
    for (let c = 0; c < chars; c++) text += ALPHABET[(chunk >> (18 - 6 * c)) & 63];
  }
  return text;
}

export function fromBase64Url(text: string): Uint8Array {
  const bytes = new Uint8Array(Math.floor((text.length * 6) / 8));
  let buffer = 0;
  let bits = 0;
  let at = 0;
  for (const char of text) {
    const value = ALPHABET.indexOf(char);
    if (value < 0) throw new Error('Not base64url');
    buffer = ((buffer << 6) | value) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes;
}

export const publicKeyOf = (secretKey: Uint8Array) => x25519.getPublicKey(secretKey);

export function newKeyPair(randomBytes: RandomBytes): KeyPair {
  const secretKey = randomBytes(32);
  return { secretKey, publicKey: publicKeyOf(secretKey) };
}

/** Tự tính từ khóa công khai, không tin `keyId` server gửi. */
export const keyIdOf = (publicKey: Uint8Array) => bytesToHex(sha256(publicKey)).slice(0, 16);

/** Xếp theo byte để hai phía ghép ra cùng một chuỗi. */
function ordered(a: Uint8Array, b: Uint8Array): [Uint8Array, Uint8Array] {
  const at = a.findIndex((byte, i) => byte !== b[i]);
  return at >= 0 && a[at]! > b[at]! ? [b, a] : [a, b];
}

/** Hai người ra cùng một khóa cho cuộc này, nên người gửi đọc lại được tin của mình. */
export function conversationKey(
  secretKey: Uint8Array,
  peerPublicKey: Uint8Array,
  threadId: string,
): Uint8Array {
  const shared = x25519.getSharedSecret(secretKey, peerPublicKey);
  const salt = sha256(concatBytes(...ordered(publicKeyOf(secretKey), peerPublicKey)));
  return hkdf(sha256, shared, salt, utf8ToBytes('homecare-dm-v1|' + threadId), 32);
}

/** Server đổi cuộc, đổi người gửi hay phát lại tin ở mã khác thì AAD lệch và giải mã hỏng. */
const aad = (context: MessageContext, { senderKeyId, recipientKeyId }: KeyIds) =>
  utf8ToBytes(
    [
      'v1',
      context.threadId,
      context.clientMessageId,
      context.senderPublicId,
      senderKeyId,
      recipientKeyId,
    ].join('|'),
  );

/** Đệm khoảng trắng cho tròn bội 64 byte để độ dài bản mã không lộ nội dung. */
function padded(body: string): Uint8Array {
  const json = utf8ToBytes(JSON.stringify({ body }));
  const out = new Uint8Array(Math.ceil(json.length / 64) * 64).fill(0x20);
  out.set(json);
  return out;
}

export function encryptMessage(
  key: Uint8Array,
  body: string,
  context: MessageContext,
  { senderKeyId, recipientKeyId }: KeyIds,
  randomBytes: RandomBytes,
): DirectCipher {
  const nonce = randomBytes(24);
  const ids = { senderKeyId, recipientKeyId };
  const sealed = xchacha20poly1305(key, nonce, aad(context, ids)).encrypt(padded(body));
  return { v: 1, ...ids, nonce: toBase64Url(nonce), ciphertext: toBase64Url(sealed) };
}

/** Ném lỗi khi sai khóa, sai ngữ cảnh hoặc dữ liệu bị sửa. */
export function decryptMessage(
  key: Uint8Array,
  cipher: DirectCipher,
  context: MessageContext,
): string {
  const opened = xchacha20poly1305(key, fromBase64Url(cipher.nonce), aad(context, cipher)).decrypt(
    fromBase64Url(cipher.ciphertext),
  );
  // Giải UTF-8 bằng hàm có sẵn của JS, không trông vào `TextDecoder` của máy.
  const json = decodeURIComponent(bytesToHex(opened).replace(/../g, '%$&'));
  const { body } = JSON.parse(json) as { body?: unknown };
  if (typeof body !== 'string') throw new Error('Bad plaintext');
  return body;
}

/** Mã bảo mật để hai người so: 30 chữ số chia 6 nhóm, hai máy ra giống nhau. */
export function safetyNumber(a: Uint8Array, b: Uint8Array): string[] {
  const hash = sha256(concatBytes(utf8ToBytes('homecare-safety-v1'), ...ordered(a, b)));
  return Array.from({ length: 6 }, (_, group) => {
    const chunk = hash.subarray(group * 5, group * 5 + 5);
    const value = chunk.reduce((sum, byte) => (sum * 256 + byte) % 100_000, 0);
    return String(value).padStart(5, '0');
  });
}
