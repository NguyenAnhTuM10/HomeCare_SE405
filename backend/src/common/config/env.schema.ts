/**
 * Cấu hình HC-126/HC-128: CoreModule kiểm môi trường khi khởi động API và worker.
 * Cổng chính thức cần HTTPS và worker giới hạn tần suất đối soát theo ADR-0003.
 */
import { z } from 'zod';
import { deployEnvOf } from './deploy-env';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
// HC-36: địa chỉ mở cổng và quay về là URL HTTP(S) tuyệt đối theo hợp đồng sandbox.
const httpUrl = z.url({ protocol: /^https?$/ });

const VNPAY_SANDBOX_HOST = 'sandbox.vnpayment.vn';
const isLoopback = (url: string) =>
  ['localhost', '127.0.0.1'].includes(URL.parse(url)?.hostname ?? '');

/**
 * Every environment variable the API reads. The process refuses to start when one is invalid,
 * so misconfiguration fails at deploy time instead of at the first request.
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    /**
     * Server nào: staging và production đều chạy NODE_ENV=production, biến này mới phân biệt được (deploy-env.ts).
     * Để trống ở máy dev. Compose truyền chuỗi rỗng khi chưa đặt nên coi như không có.
     */
    DEPLOY_ENV: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.enum(['staging', 'production']).optional(),
    ),
    /** Same image, two roles: `api` serves HTTP/WebSocket behind the load balancer, `worker` runs jobs. */
    APP_ROLE: z.enum(['api', 'worker']).default('api'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),
    /**
     * Number of reverse-proxy hops to trust for X-Forwarded-For (1 behind Nginx).
     * Production behind Nginx MUST set 1: with 0 every request carries the proxy address, so the
     * per-IP login lockout would hit all users at once (docs/specs/identity-login-lockout.md).
     */
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),

    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),

    S3_ENDPOINT: httpUrl.default('http://127.0.0.1:9000'),
    S3_BUCKET: z.string().min(3).default('homecare-photos'),
    S3_ACCESS_KEY: z
      .string()
      .refine((value) => value.trim().length > 0)
      .optional(),
    S3_SECRET_KEY: z
      .string()
      .refine((value) => value.trim().length > 0)
      .optional(),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(14),
    COOKIE_SECURE: bool.default(false),

    /**
     * HC-22/HC-89: đích nhận `?token=...`; token đặt lại sống PASSWORD_RESET_TTL_MINUTES phút và chỉ dùng một lần.
     * Mặc định là deep link mở màn đặt lại trong app Expo (`homecare://reset-password`); production có thể
     * đặt URL HTTPS universal link nếu muốn mở bằng trình duyệt.
     */
    PASSWORD_RESET_URL: z
      .string()
      .trim()
      .refine(
        (value) => /^(?:https?|homecare):\/\/\S+$/.test(value),
        'PASSWORD_RESET_URL phải là URL http(s) hoặc deep link homecare://',
      )
      .default('homecare://reset-password'),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),

    // ADR-0003: backend và sandbox dùng cùng mã merchant và khóa HMAC; cấu hình sai dừng lúc khởi động.
    // Có mặc định cho máy dev để `pnpm dev` của cả nhóm chạy ngay sau khi pull, không phải tự điền khóa.
    // Khóa mặc định bắt đầu bằng `dev-` nên kiểm tra production bên dưới vẫn từ chối nó (quy tắc 8).
    // HC-125: `vnpay` là sandbox chính thức của VNPay (thẻ), `mock-vnpay` là cổng tự làm cho dev, CI và demo QR
    // (ADR-0003). Kiểm tra riêng cho `vnpay` nằm ở superRefine bên dưới.
    VNPAY_PROVIDER: z.enum(['mock-vnpay', 'vnpay']).default('mock-vnpay'),
    /** Tua nhanh hạn và vận đơn khi trình bày. Bật được ở máy dev và staging; production từ chối khởi động. */
    DEMO_TOOLS: bool.default(false),
    VNPAY_TMN_CODE: z
      .string()
      .regex(/^[A-Za-z0-9]{8}$/)
      .default('HCDEMO01'),
    VNPAY_HASH_SECRET: z
      .string()
      .refine((value) => value.trim().length > 0, 'Thiếu khóa HMAC VNPay')
      .default('dev-local-vnpay-secret'),
    VNPAY_PAYMENT_URL: httpUrl.default('http://127.0.0.1:4100/paymentv2/vpcpay.html'),
    // HC-128: giới hạn tần suất quét để các worker không dồn truy vấn lên cổng.
    PAYMENT_RECONCILE_INTERVAL_MS: z.coerce.number().int().min(5000).max(2147483647).default(60000),
    // HC-127/HC-128: dùng chung cho hai lệnh refund và querydr; trống thì lấy máy chủ của VNPAY_PAYMENT_URL.
    // Compose truyền chuỗi rỗng khi chưa đặt nên coi như không có.
    VNPAY_REFUND_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      httpUrl.optional(),
    ),
    VNPAY_RETURN_URL: httpUrl.default('http://127.0.0.1:3020/'),
    /** Khoản trả qua cổng được hoàn vào Ví trong app (docs/specs/wallet.md). `false`: hoàn qua API của cổng như HC-127. */
    REFUND_TO_WALLET: bool.default(true),

    BOOKING_LATE_CANCELLATION_FEE_VND: z.coerce
      .number()
      .int()
      .min(0)
      .max(2_147_483_647)
      .default(30_000),
    TECHNICIAN_DEBT_LIMIT_VND: z.coerce.number().int().min(1).max(2_147_483_647).default(300_000),

    /** Disables rate limiting (e2e tests only). Ignored in production. */
    THROTTLE_DISABLED: bool.default(false),
    /** Worker: how often the outbox relay polls, in ms */
    OUTBOX_POLL_MS: z.coerce.number().int().positive().default(1000),
    /** HC-48: worker poll for proactive suggestion pushes, in ms (default 1 hour; Redis day-lock sends once/day) */
    RECOMMENDATION_PUSH_POLL_MS: z.coerce.number().int().positive().default(3_600_000),
    /** HC-70: worker quét thiết bị đến hạn bảo trì theo chu kỳ, tính bằng ms. */
    MAINTENANCE_REMINDER_POLL_MS: z.coerce.number().int().positive().default(3_600_000),
    /** Redis key prefix of every BullMQ queue (separates environments sharing one Redis) */
    // Hai biến của hàng đợi job (HC-86): tiền tố khóa Redis và số lần thử mặc định. Cả hai có mặc định nên không bắt buộc cấu hình.
    QUEUE_PREFIX: z.string().min(1).default('homecare'),
    /** Attempts per job (first run + retries) unless a queue overrides it; backoff is exponential from 1s */
    QUEUE_DEFAULT_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    /** Realtime: most Socket.IO connections one user may hold at once, across all replicas */
    REALTIME_MAX_SOCKETS_PER_USER: z.coerce.number().int().positive().default(5),

    // HC-44: outgoing email. The defaults point at Mailpit (`pnpm infra:up`, UI http://localhost:8025)
    // so dev machines and CI start without SMTP settings; staging/production set real values.
    /** SMTP server as a URL, e.g. smtp://127.0.0.1:1025 or smtps://user:pass@smtp.example.com:465 */
    EXPO_ACCESS_TOKEN: z.string().trim().min(1).optional(),
    SMTP_URL: z.string().min(1).default('smtp://127.0.0.1:1025'),
    /** Sender of every email, e.g. "HomeCare <no-reply@homecare.vn>" */
    MAIL_FROM: z.string().min(1).default('HomeCare <no-reply@homecare.local>'),

    // HC-53: trợ lý AI (Gemini). Mặc định rỗng để CI và máy dev khởi động không cần khóa; khi rỗng chỉ riêng
    // các route của assistant trả ASSISTANT_NOT_CONFIGURED. Khóa chỉ nằm ở biến môi trường (quy tắc 8).
    /** Gemini API key from Google AI Studio. Empty = the assistant is switched off */
    AI_API_KEY: z.string().trim().default(''),
    /** Model used by the agent. Pick one your key can use (see docs/specs/assistant.md section 11) */
    AI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
    /** HC-95: embedding model of the policy search (RAG); same key as AI_API_KEY */
    AI_EMBEDDING_MODEL: z.string().min(1).default('gemini-embedding-001'),
    /** Messages one customer may send to the assistant per day (Vietnam time) */
    ASSISTANT_MAX_MESSAGES_PER_DAY: z.coerce.number().int().positive().default(30),
    /** Model calls per minute for the whole system (all replicas); set to the RPM limit of your key */
    ASSISTANT_MAX_PROVIDER_CALLS_PER_MINUTE: z.coerce.number().int().positive().default(10),
  })
  .superRefine((env, ctx) => {
    // Môi trường thử của VNPay chạy bằng thẻ thử, không có tiền thật.
    const testMoney =
      env.VNPAY_PROVIDER === 'mock-vnpay' ||
      URL.parse(env.VNPAY_PAYMENT_URL)?.host === VNPAY_SANDBOX_HOST;
    if (env.DEMO_TOOLS && (!testMoney || deployEnvOf(env) === 'production')) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEMO_TOOLS'],
        message:
          'Không được bật tua nhanh trên production (server staging phải đặt DEPLOY_ENV=staging) hoặc với cổng thu tiền thật',
      });
    }
    // HC-125: cổng thật không chạy được với cấu hình của cổng mock, nên chặn lúc khởi động ở MỌI môi trường
    // thay vì để khách thấy lỗi trên trang VNPay. Thông báo chỉ nêu tên biến (quy tắc 8).
    if (env.VNPAY_PROVIDER === 'vnpay') {
      if (env.VNPAY_TMN_CODE === 'HCDEMO01') {
        ctx.addIssue({
          code: 'custom',
          path: ['VNPAY_TMN_CODE'],
          message: 'The sample merchant code cannot be used with VNPAY_PROVIDER=vnpay',
        });
      }
      if (/^\s*(dev-|stack-local-only)/i.test(env.VNPAY_HASH_SECRET)) {
        ctx.addIssue({
          code: 'custom',
          path: ['VNPAY_HASH_SECRET'],
          message: 'A sample secret cannot be used with VNPAY_PROVIDER=vnpay',
        });
      }
      // HC-126: cả checkout trên điện thoại cũng phải quay về API qua HTTPS.
      // HC-127: VNPAY_REFUND_URL là tùy chọn, nhưng đã đặt thì lệnh hoàn tiền không được đi qua HTTP.
      for (const key of ['VNPAY_PAYMENT_URL', 'VNPAY_RETURN_URL', 'VNPAY_REFUND_URL'] as const) {
        const url = env[key];
        if (url === undefined || /^https:/i.test(url.trim())) continue;
        // Chạy thử trên máy: trình duyệt quay về API của chính máy này nên không cần chứng chỉ HTTPS.
        const onThisMachine = deployEnvOf(env) === 'local' && testMoney && isLoopback(url);
        if (key === 'VNPAY_RETURN_URL' && onThisMachine) continue;
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'Must use HTTPS with VNPAY_PROVIDER=vnpay',
        });
      }
      // HC-126: cổng thật phải quay về handler xác minh của API, kể cả khi URL dùng HTTPS.
      if (URL.parse(env.VNPAY_RETURN_URL)?.pathname !== '/api/v1/payments/vnpay/return') {
        ctx.addIssue({
          code: 'custom',
          path: ['VNPAY_RETURN_URL'],
          message: 'VNPAY_RETURN_URL must use path /api/v1/payments/vnpay/return',
        });
      }
    }
    if (env.NODE_ENV === 'production') {
      if (!env.S3_ACCESS_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['S3_ACCESS_KEY'],
          message: 'Required in production',
        });
      }
      if (!env.S3_SECRET_KEY || env.S3_SECRET_KEY === 'homecare-secret') {
        ctx.addIssue({
          code: 'custom',
          path: ['S3_SECRET_KEY'],
          message: 'A non-development storage secret is required in production',
        });
      }
      if (env.JWT_ACCESS_SECRET.startsWith('dev-')) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_ACCESS_SECRET'],
          message: 'Development JWT secret must not be used in production',
        });
      }
      // CLAUDE.md quy tắc 8: khóa mẫu dùng thử không được mang sang production.
      if (/^\s*dev-/i.test(env.VNPAY_HASH_SECRET)) {
        ctx.addIssue({
          code: 'custom',
          path: ['VNPAY_HASH_SECRET'],
          message: 'Development VNPay secret must not be used in production',
        });
      }
      if (!env.COOKIE_SECURE) {
        ctx.addIssue({
          code: 'custom',
          path: ['COOKIE_SECURE'],
          message: 'COOKIE_SECURE must be true in production',
        });
      }
    }
  })
  .transform((env) => ({
    ...env,
    S3_ACCESS_KEY: env.S3_ACCESS_KEY ?? 'homecare',
    S3_SECRET_KEY: env.S3_SECRET_KEY ?? 'homecare-secret',
  }));

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${issues.join('\n')}`);
  }
  return parsed.data;
}
