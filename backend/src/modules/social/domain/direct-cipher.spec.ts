import { contentRefusal, keyIdOf, parsePublicKey } from './direct-cipher';

describe('khóa công khai', () => {
  it('chỉ nhận 32 byte base64url khác toàn 0', () => {
    const key = Buffer.alloc(32, 7);
    expect(parsePublicKey(key.toString('base64url'))).toEqual(key);
    expect(parsePublicKey(Buffer.alloc(32).toString('base64url'))).toBeUndefined();
    expect(parsePublicKey(Buffer.alloc(31, 7).toString('base64url'))).toBeUndefined();
    expect(parsePublicKey('A'.repeat(42) + 'B')).toBeUndefined();
    expect(keyIdOf(key)).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('nội dung tin', () => {
  const keys = { senderKeyId: 'a', recipientKeyId: 'b' };
  const cipher = { senderKeyId: 'a', recipientKeyId: 'b' };
  const base = { shop: false, hasBody: false, ...keys };

  it('tin mã hóa phải dùng khóa hiện hành của cả hai', () => {
    expect(contentRefusal({ ...base, cipher })).toBeUndefined();
    expect(contentRefusal({ ...base, cipher: { ...cipher, senderKeyId: 'x' } })).toBe(
      'KEY_CHANGED',
    );
    expect(contentRefusal({ ...base, cipher: { ...cipher, recipientKeyId: 'x' } })).toBe(
      'KEY_CHANGED',
    );
    expect(contentRefusal({ ...base, recipientKeyId: undefined, cipher })).toBe('KEY_CHANGED');
  });

  it('chữ thường chỉ qua khi một bên chưa có khóa', () => {
    expect(contentRefusal({ ...base, hasBody: true })).toBe('ENCRYPTION_REQUIRED');
    expect(contentRefusal({ ...base, hasBody: true, recipientKeyId: undefined })).toBeUndefined();
    expect(contentRefusal({ ...base, hasBody: true, senderKeyId: undefined })).toBeUndefined();
    expect(contentRefusal(base)).toBeUndefined();
  });

  it('cuộc gian hàng không nhận tin mã hóa, chữ thường vẫn được', () => {
    expect(contentRefusal({ ...base, shop: true, cipher })).toBe('SHOP_CIPHER');
    expect(contentRefusal({ ...base, shop: true, hasBody: true })).toBeUndefined();
  });
});
