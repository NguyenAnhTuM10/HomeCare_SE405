/**
 * Unit HC-126/HC-128: Jest kiểm cấu hình của API và worker trước khi tạo kết nối.
 * ADR-0003 yêu cầu URL HTTPS cho VNPay và vẫn cho phép HTTP khi dùng mock.
 */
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

  // HC-128: tránh hỏi cổng quá dày khi worker cấu hình nhầm đơn vị.
  it('validates the reconciliation interval', () => {
    expect(validateEnv(base).PAYMENT_RECONCILE_INTERVAL_MS).toBe(60000);
    // Compose truyền chuỗi rỗng khi chưa đặt biến tùy chọn.
    expect(validateEnv({ ...base, VNPAY_REFUND_URL: '' }).VNPAY_REFUND_URL).toBeUndefined();
    expect(
      validateEnv({ ...base, PAYMENT_RECONCILE_INTERVAL_MS: '5000' }).PAYMENT_RECONCILE_INTERVAL_MS,
    ).toBe(5000);
    expect(() => validateEnv({ ...base, PAYMENT_RECONCILE_INTERVAL_MS: '4999' })).toThrow(
      /PAYMENT_RECONCILE_INTERVAL_MS/,
    );
  });

  // HC-125: cổng VNPay chính thức chỉ khởi động với mã merchant, khóa và URL của chính VNPay, ở mọi môi trường.
  describe('official VNPay gateway', () => {
    const vnpay = {
      ...base,
      VNPAY_PROVIDER: 'vnpay',
      VNPAY_RETURN_URL: 'https://example.test/api/v1/payments/vnpay/return',
      VNPAY_TMN_CODE: 'TESTVNP1',
      VNPAY_HASH_SECRET: 'unit-test-vnpay-secret',
      VNPAY_PAYMENT_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    };

    it('accepts a real merchant configuration and keeps the mock gateway by default', () => {
      expect(validateEnv(vnpay).VNPAY_PROVIDER).toBe('vnpay');
      expect(validateEnv(base).VNPAY_PROVIDER).toBe('mock-vnpay');
    });

    // D1: HTTPS vẫn phải trỏ đúng route callback; lỗi cấu hình không in URL đã nhập.
    it.each([
      'https://example.test/',
      'https://example.test/api/v1/payments/vnpay/ipn',
      'https://example.test/api/v1/payments/vnpay/return/',
    ])('D1 rejects an incorrect VNPay return path (%s)', (value) => {
      const load = () => validateEnv({ ...vnpay, VNPAY_RETURN_URL: value });
      expect(load).toThrow(/VNPAY_RETURN_URL/);
      expect(load).not.toThrow(value);
    });

    // D2 và D3: kiểm URL được giữ nguyên để phân biệt quy tắc của hai cổng.
    it('D2 accepts the exact HTTPS VNPay return path', () => {
      expect(validateEnv(vnpay).VNPAY_RETURN_URL).toBe(vnpay.VNPAY_RETURN_URL);
    });

    it('D3 accepts an arbitrary HTTP return path for mock VNPay', () => {
      const url = 'http://example.test/demo/receipt';
      expect(
        validateEnv({ ...base, VNPAY_PROVIDER: 'mock-vnpay', VNPAY_RETURN_URL: url }),
      ).toMatchObject({ VNPAY_PROVIDER: 'mock-vnpay', VNPAY_RETURN_URL: url });
    });

    // Mỗi ca chỉ sai một biến; lỗi phải nêu tên biến mà không in giá trị (CLAUDE.md quy tắc 8).
    it.each([
      ['the sample TmnCode', 'VNPAY_TMN_CODE', 'HCDEMO01'],
      ['a dev- secret', 'VNPAY_HASH_SECRET', 'dev-local-vnpay-secret'],
      [
        'the stack secret',
        'VNPAY_HASH_SECRET',
        'stack-local-only-vnpay-secret-replace-in-real-deploys',
      ],
      ['a non-HTTPS return URL', 'VNPAY_RETURN_URL', 'http://localhost/return'],
      ['a non-HTTPS payment URL', 'VNPAY_PAYMENT_URL', 'http://127.0.0.1:4100/pay'],
      ['a non-HTTPS refund URL', 'VNPAY_REFUND_URL', 'http://127.0.0.1:4100/refund'],
      // Chuỗi không phải URL vẫn phải ra lỗi cấu hình nêu tên biến, không phải TypeError trần.
      ['a malformed payment URL', 'VNPAY_PAYMENT_URL', 'not-a-url'],
    ])('refuses %s', (_name, variable, value) => {
      const load = () => validateEnv({ ...vnpay, [variable]: value });
      expect(load).toThrow(new RegExp(variable));
      expect(load).not.toThrow(new RegExp(value));
    });

    // Bỏ trống hết thì mặc định của cổng mock không được lọt sang cổng thật.
    it('refuses the built-in defaults', () => {
      const {
        VNPAY_TMN_CODE: _tmn,
        VNPAY_HASH_SECRET: _secret,
        VNPAY_PAYMENT_URL: _url,
        ...defaults
      } = vnpay;
      expect(() => validateEnv(defaults)).toThrow(
        /VNPAY_TMN_CODE[\s\S]*VNPAY_HASH_SECRET[\s\S]*VNPAY_PAYMENT_URL/,
      );
    });

    it('rejects an unknown provider', () => {
      expect(() => validateEnv({ ...base, VNPAY_PROVIDER: 'momo' })).toThrow(/VNPAY_PROVIDER/);
    });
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
