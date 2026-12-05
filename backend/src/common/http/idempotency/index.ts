// Public API của thư mục idempotency: bên ngoài chỉ import qua file này (giống index.ts của module),
// không import sâu vào từng file. PR vá bảo mật (fix/route-access-and-idempotency).
export { Idempotent, IDEMPOTENCY_SCOPE_KEY } from './idempotent.decorator';
export { IdempotencyStore, IDEMPOTENCY_TTL_MS } from './idempotency.store';
export type {
  IdempotencyAcquireInput,
  IdempotencyAcquireResult,
  IdempotencyCompleteInput,
  IdempotencyReleaseInput,
} from './idempotency.store';
export {
  IdempotencyInterceptor,
  IDEMPOTENCY_KEY_REGEX,
  IDEMPOTENT_REPLAYED_HEADER,
  canonicalJson,
  computeRequestHash,
} from './idempotency.interceptor';
