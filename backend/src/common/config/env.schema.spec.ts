import { validateEnv } from './env.schema';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'dev-access-secret-change-me-please-32chars',
  // HC-36: cấu hình merchant giả phục vụ kiểm tra hợp đồng env.
  VNPAY_TMN_CODE: 'HCDEMO01',
  VNPAY_HASH_SECRET: 'dev-test-vnpay-only',
  VNPAY_RETURN_URL: 'http://localhost:3020/',
};

describe('validateEnv', () => {
  it('applies defaults and parses lists', () => {
    const env = validateEnv({ ...base, CORS_ORIGINS: 'http://a.test, http://b.test' });
    expect(env.PORT).toBe(4000);
    expect(env.APP_ROLE).toBe('api');
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
  });

  it('rejects a short JWT secret', () => {
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('requires explicit MinIO credentials in production and keeps local defaults', () => {
    const production = {
      ...base,
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'x'.repeat(48),
      VNPAY_HASH_SECRET: 'production-vnpay-secret',
      COOKIE_SECURE: 'true',
    };
    expect(validateEnv(base)).toMatchObject({
      S3_ACCESS_KEY: 'homecare',
      S3_SECRET_KEY: 'homecare-secret',
    });
    expect(() => validateEnv(production)).toThrow(/S3_ACCESS_KEY[\s\S]*S3_SECRET_KEY/);
    expect(() =>
      validateEnv({
        ...production,
        S3_ACCESS_KEY: 'homecare',
        S3_SECRET_KEY: 'homecare-secret',
      }),
    ).toThrow(/S3_SECRET_KEY/);
    expect(
      validateEnv({
        ...production,
        S3_ACCESS_KEY: 'homecare',
        S3_SECRET_KEY: 'configured-storage-secret',
      }),
    ).toMatchObject({ S3_ACCESS_KEY: 'homecare', S3_SECRET_KEY: 'configured-storage-secret' });
  });

  it('refuses development secrets and insecure cookies in production', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'production' })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'x'.repeat(48),
        COOKIE_SECURE: 'false',
      }),
    ).toThrow(/COOKIE_SECURE/);
  });

  // ADR-0003 yêu cầu khóa HMAC; khóa mẫu chỉ dùng khi chạy thử.
  it('requires a VNPay secret and refuses the development placeholder in production', () => {
    expect(() => validateEnv({ ...base, VNPAY_HASH_SECRET: '' })).toThrow(/VNPAY_HASH_SECRET/);
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'x'.repeat(48),
        COOKIE_SECURE: 'true',
      }),
    ).toThrow(/VNPAY_HASH_SECRET/);
  });

  // Máy dev chưa có biến VNPay (.env cũ) vẫn khởi động được nhờ khóa dev; production thì vẫn bị từ chối.
  it('falls back to dev VNPay defaults outside production but refuses them in production', () => {
    const {
      VNPAY_TMN_CODE: _tmn,
      VNPAY_HASH_SECRET: _secret,
      VNPAY_RETURN_URL: _return,
      ...withoutVnpay
    } = base;
    expect(validateEnv(withoutVnpay)).toMatchObject({
      VNPAY_TMN_CODE: 'HCDEMO01',
      VNPAY_HASH_SECRET: 'dev-local-vnpay-secret',
      VNPAY_RETURN_URL: 'http://127.0.0.1:3020/',
    });
    expect(() =>
      validateEnv({
        ...withoutVnpay,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'x'.repeat(48),
        COOKIE_SECURE: 'true',
      }),
    ).toThrow(/VNPAY_HASH_SECRET/);
  });

  // HC-53: trợ lý AI. Không có khóa thì chỉ riêng trợ lý tắt, ứng dụng vẫn khởi động.
  it('starts without an AI key and defaults the assistant settings', () => {
    expect(validateEnv(base)).toMatchObject({
      AI_API_KEY: '',
      AI_MODEL: 'gemini-3.5-flash-lite',
      AI_EMBEDDING_MODEL: 'gemini-embedding-001',
      ASSISTANT_MAX_MESSAGES_PER_DAY: 30,
      ASSISTANT_MAX_PROVIDER_CALLS_PER_MINUTE: 10,
    });
  });

  it('trims the AI key and parses the assistant limits as numbers', () => {
    const env = validateEnv({
      ...base,
      AI_API_KEY: '  key-from-env  ',
      ASSISTANT_MAX_MESSAGES_PER_DAY: '50',
      ASSISTANT_MAX_PROVIDER_CALLS_PER_MINUTE: '5',
    });
    expect(env.AI_API_KEY).toBe('key-from-env');
    expect(env.ASSISTANT_MAX_MESSAGES_PER_DAY).toBe(50);
    expect(env.ASSISTANT_MAX_PROVIDER_CALLS_PER_MINUTE).toBe(5);
  });

  it('rejects an assistant limit of zero', () => {
    expect(() => validateEnv({ ...base, ASSISTANT_MAX_MESSAGES_PER_DAY: '0' })).toThrow(
      /ASSISTANT_MAX_MESSAGES_PER_DAY/,
    );
  });
});
