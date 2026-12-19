import type { AppConfig } from '../../common/config/app-config';
import { StorageService } from './storage.service';

describe('StorageService', () => {
  const config = {
    get: (key: string) =>
      ({
        S3_ENDPOINT: 'http://127.0.0.1:9000',
        S3_BUCKET: 'test-photos',
        S3_ACCESS_KEY: 'test-access-key',
        S3_SECRET_KEY: 'test-storage-secret',
        JWT_ACCESS_SECRET: 'test-jwt-secret-for-signing-uploads',
      })[key],
  } as AppConfig;
  const storage = new StorageService(config);
  afterAll(() => storage.onModuleDestroy());

  // URL đọc ảnh phải hết hạn sau 5 phút mặc định và tôn trọng thời hạn tùy chỉnh.
  it('presigns a GET for the requested photo with a short expiry', async () => {
    const key = 'disputes/customer/photo.jpg';
    const url = new URL(await storage.presignGet(key));
    expect(url.origin).toBe('http://127.0.0.1:9000');
    expect(url.pathname).toBe(`/test-photos/${key}`);
    expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy();
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    const custom = new URL(await storage.presignGet(key, 60));
    expect(custom.searchParams.get('X-Amz-Expires')).toBe('60');
  });

  it('presigns a path-style, conditional PUT using the configured S3 endpoint', async () => {
    const url = new URL(await storage.presignPut('report/before'));
    expect(url.origin).toBe('http://127.0.0.1:9000');
    expect(url.pathname).toBe('/test-photos/report/before');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('30');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('if-none-match');
  });

  it('rejects expired signatures and signatures from a different upload scope', () => {
    const expiresAt = Date.now() + 300_000;
    const expiredAt = Date.now() - 1;
    const signature = storage.signUpload('report/before', expiresAt);
    expect(() =>
      storage.assertUploadSignature('report/before', expiresAt, signature),
    ).not.toThrow();
    expect(() => storage.assertUploadSignature('report/after', expiresAt, signature)).toThrow();
    expect(() =>
      storage.assertUploadSignature(
        'report/before',
        expiredAt,
        storage.signUpload('report/before', expiredAt),
      ),
    ).toThrow();
  });
});
