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
