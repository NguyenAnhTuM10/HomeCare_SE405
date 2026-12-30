import { x25519 } from '@noble/curves/ed25519.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { directCipherSchema } from '@homecare/shared';
import {
  conversationKey,
  decryptMessage,
  encryptMessage,
  fromBase64Url,
  keyIdOf,
  newKeyPair,
  safetyNumber,
  toBase64Url,
} from './crypto';

const random = (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length));
const alice = newKeyPair(random);
const bob = newKeyPair(random);
const context = { threadId: 'thread-1', clientMessageId: 'message-1', senderPublicId: 'alice' };
const ids = { senderKeyId: keyIdOf(alice.publicKey), recipientKeyId: keyIdOf(bob.publicKey) };
const aliceKey = conversationKey(alice.secretKey, bob.publicKey, context.threadId);
const bobKey = conversationKey(bob.secretKey, alice.publicKey, context.threadId);
const seal = (body: string) => encryptMessage(aliceKey, body, context, ids, random);
/** Lật một bit của byte đầu. */
const flip = (text: string) => {
  const bytes = fromBase64Url(text);
  bytes[0]! ^= 1;
  return toBase64Url(bytes);
};

describe('mã hóa đầu cuối', () => {
  it('đúng vector X25519 của RFC 7748 mục 6.1', () => {
    const a = hexToBytes('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
    const b = hexToBytes('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb');
    const pa = '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a';
    const pb = 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f';
    const shared = '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742';
    expect(bytesToHex(x25519.getPublicKey(a))).toBe(pa);
    expect(bytesToHex(x25519.getPublicKey(b))).toBe(pb);
    expect(bytesToHex(x25519.getSharedSecret(a, hexToBytes(pb)))).toBe(shared);
    expect(bytesToHex(x25519.getSharedSecret(b, hexToBytes(pa)))).toBe(shared);
  });

  it('base64url đi về đúng ở mọi độ dài', () => {
    for (let length = 0; length < 70; length++) {
      const bytes = random(length);
      const text = toBase64Url(bytes);
      const standard = btoa(String.fromCharCode(...bytes));
      expect(text).toBe(standard.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
      expect(fromBase64Url(text)).toEqual(bytes);
    }
  });

  it('người nhận và người gửi đều giải được, đúng hình dạng phong bì', () => {
    const cipher = seal('Chào bạn, mai rảnh không?');
    expect(directCipherSchema.parse(cipher)).toEqual(cipher);
    expect(decryptMessage(bobKey, cipher, context)).toBe('Chào bạn, mai rảnh không?');
    expect(decryptMessage(aliceKey, cipher, context)).toBe('Chào bạn, mai rảnh không?');
  });

  it('tráo ngữ cảnh hoặc sửa một byte thì thất bại', () => {
    const cipher = seal('bí mật');
    for (const wrong of [
      { ...context, threadId: 'thread-2' },
      { ...context, clientMessageId: 'message-2' },
      { ...context, senderPublicId: 'bob' },
    ])
      expect(() => decryptMessage(bobKey, cipher, wrong)).toThrow();
    for (const wrong of [
      { ...cipher, ciphertext: flip(cipher.ciphertext) },
      { ...cipher, nonce: flip(cipher.nonce) },
      { ...cipher, senderKeyId: cipher.recipientKeyId },
    ])
      expect(() => decryptMessage(bobKey, wrong, context)).toThrow();
    const otherThread = conversationKey(bob.secretKey, alice.publicKey, 'thread-2');
    expect(() => decryptMessage(otherThread, cipher, context)).toThrow();
  });

  it('cùng nội dung ra bản mã khác nhau, độ dài không lộ nội dung ngắn', () => {
    expect(seal('a').ciphertext).not.toBe(seal('a').ciphertext);
    expect(seal('a').nonce).not.toBe(seal('a').nonce);
    expect(seal('a').ciphertext).toHaveLength(seal('b'.repeat(40)).ciphertext.length);
  });

  it('tiếng Việt, emoji và xuống dòng giữ nguyên', () => {
    const body = 'Đến 8 giờ nhé 🧹\nCảm ơn "bạn" 100%';
    expect(decryptMessage(bobKey, seal(body), context)).toBe(body);
  });

  it('1000 ký tự xấu nhất vẫn vừa giới hạn của server', () => {
    const body = String.fromCharCode(1).repeat(1000);
    const cipher = seal(body);
    expect(directCipherSchema.safeParse(cipher).success).toBe(true);
    expect(decryptMessage(bobKey, cipher, context)).toBe(body);
  });

  it('mã bảo mật hai phía giống nhau: 6 nhóm 5 số', () => {
    const mine = safetyNumber(alice.publicKey, bob.publicKey);
    expect(mine).toEqual(safetyNumber(bob.publicKey, alice.publicKey));
    expect(mine).toHaveLength(6);
    expect(mine.join('')).toMatch(/^\d{30}$/);
    expect(safetyNumber(alice.publicKey, newKeyPair(random).publicKey)).not.toEqual(mine);
  });
});
