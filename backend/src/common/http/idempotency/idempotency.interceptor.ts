import { createHash } from 'node:crypto';
import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
  RequestMethod,
} from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import {
  Observable,
  catchError,
  concatMap,
  defaultIfEmpty,
  from,
  mergeMap,
  of,
  throwError,
} from 'rxjs';
import { AppException } from '../app.exception';
import { IDEMPOTENCY_SCOPE_KEY } from './idempotent.decorator';
import { IdempotencyStore } from './idempotency.store';

// Định dạng key do client sinh (thường là UUID): giới hạn ký tự + độ dài để không nhét rác vào DB.
export const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9_-]{8,128}$/;
// Header báo cho client biết đây là response phát lại, handler không chạy lần nữa.
export const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed';

type IdempotentRequest = Request & { user?: { id?: string } };

/**
 * Global HTTP interceptor registered via `APP_INTERCEPTOR`. Active only on routes decorated
 * with `@Idempotent(scope)`. Persists lock and response state in Postgres via `IdempotencyStore`
 * so retries across any API replica are safe.
 *
 * Tầng: Interceptor (bọc quanh controller handler). Việc duy nhất: biến route @Idempotent thành "gửi lại
 * bao nhiêu lần cũng chỉ xử lý một lần" (chống trừ tiền/tạo booking hai lần khi mạng chập chờn, bấm đúp).
 * PR vá bảo mật (fix/route-access-and-idempotency). Gọi IdempotencyStore (lưu Postgres); không đụng Prisma trực tiếp.
 * Thứ tự: Guard (có req.user) -> Interceptor này -> controller -> Interceptor lưu kết quả.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly store: IdempotencyStore,
  ) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> | Promise<Observable<unknown>> {
    if (context.getType() !== 'http') return next.handle();

    // Route không gắn @Idempotent thì interceptor toàn cục này đứng ngoài, không ảnh hưởng gì.
    const scope = this.reflector.getAllAndOverride<string | undefined>(IDEMPOTENCY_SCOPE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!scope) return next.handle();

    return this.handleIdempotent(context, next, scope);
  }

  private async handleIdempotent(
    context: ExecutionContext,
    next: CallHandler,
    scope: string,
  ): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const req = http.getRequest<IdempotentRequest>();
    const res = http.getResponse<Response>();

    // Key được gắn với userId để người A không thể "phát lại" response của người B (cô lập theo user).
    const userId = req.user?.id;
    if (!userId) {
      throw AppException.unauthenticated();
    }

    // Bắt buộc có Idempotency-Key hợp lệ; thiếu -> 400 (route tạo tiền mà không có key là không an toàn).
    const rawKey = req.headers['idempotency-key'];
    if (typeof rawKey !== 'string' || !IDEMPOTENCY_KEY_REGEX.test(rawKey)) {
      throw new AppException(
        'IDEMPOTENCY_KEY_REQUIRED',
        'Thiếu hoặc sai định dạng header Idempotency-Key (8–128 ký tự A-Z, a-z, 0-9, _, -)',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Hash = SHA-256(method + path + body chuẩn hóa). Dùng để phát hiện cùng key nhưng request KHÁC
    // (client lỗi/tấn công): nếu so sánh chỉ theo key thì sẽ trả nhầm response của request cũ.
    const path = req.path || req.originalUrl?.split('?')[0] || '';
    const requestHash = computeRequestHash(req.method, path, req.body);

    // Giành "khóa" cho key này trong Postgres (nguyên tử, xem IdempotencyStore.acquire).
    // Kết quả có 4 nhánh: acquired / replay / in_progress / key_reused.
    const acquired = await this.store.acquire({
      userId,
      scope,
      key: rawKey,
      requestHash,
    });

    // Nhánh REPLAY: key này đã xử lý xong với đúng request y hệt -> trả lại status + body đã lưu,
    // KHÔNG chạy handler lần nữa (nên không tạo bản ghi/tiền thứ hai).
    if (acquired.state === 'replay') {
      res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
      res.status(acquired.responseStatus);
      return of(acquired.responseBody ?? undefined);
    }

    // Nhánh IN_PROGRESS: request đầu tiên cùng key vẫn đang chạy (chưa có response). Trả 409 để client
    // thử lại sau, thay vì chạy song song và tạo trùng. Đây là chỗ chặn race giữa hai request đồng thời.
    if (acquired.state === 'in_progress') {
      throw AppException.conflict(
        'IDEMPOTENCY_IN_PROGRESS',
        'Yêu cầu trước đó với Idempotency-Key này đang được xử lý, vui lòng thử lại sau',
      );
    }

    // Nhánh KEY_REUSED: cùng key nhưng nội dung request khác (hash khác) -> client dùng sai key, 409.
    if (acquired.state === 'key_reused') {
      throw AppException.conflict(
        'IDEMPOTENCY_KEY_REUSED',
        'Idempotency-Key đã được sử dụng cho một yêu cầu khác',
      );
    }

    // Nhánh ACQUIRED (còn lại): ta là request đầu tiên/duy nhất giữ key -> được chạy handler thật.
    // Lấy trước status HTTP sẽ trả để lưu kèm body, lần phát lại sẽ trả đúng status đó.
    const responseStatus = this.resolveResponseStatus(context);

    return next.handle().pipe(
      defaultIfEmpty(undefined),
      // Handler thành công: lưu status + body vào cùng dòng khóa (complete), lần sau sẽ vào nhánh REPLAY.
      // concatMap + await để chắc chắn đã lưu xong rồi mới trả response cho client.
      concatMap(async (body) => {
        await this.store.complete({
          userId,
          scope,
          key: rawKey,
          requestHash,
          responseStatus,
          responseBody: body,
        });
        return body;
      }),
      // Handler ném lỗi: GỠ khóa (release) để client có thể thử lại cùng key. Nếu giữ khóa, dòng chưa có
      // response sẽ kẹt "in_progress" tới khi hết hạn và người dùng không retry được. Lỗi gốc vẫn được ném lại.
      catchError((err: unknown) =>
        from(
          this.store.release({ userId, scope, key: rawKey, requestHash }).catch((releaseErr) => {
            this.logger.error(
              { err: releaseErr, userId, scope },
              'Failed to release idempotency key after handler error',
            );
          }),
        ).pipe(mergeMap(() => throwError(() => err))),
      ),
    );
  }

  // Suy ra status mà Nest sẽ gửi: @HttpCode nếu có, nếu không thì POST = 201, còn lại 200.
  private resolveResponseStatus(context: ExecutionContext): number {
    const handler = context.getHandler();
    const httpCode = this.reflector.get<number | undefined>(HTTP_CODE_METADATA, handler);
    if (typeof httpCode === 'number') return httpCode;

    const requestMethod = this.reflector.get<RequestMethod | undefined>(METHOD_METADATA, handler);
    return requestMethod === RequestMethod.POST ? HttpStatus.CREATED : HttpStatus.OK;
  }
}

// Chuẩn hóa JSON: sắp xếp key theo thứ tự chữ cái ở mọi cấp, bỏ key undefined. Nhờ đó {a:1,b:2} và
// {b:2,a:1} cho cùng một chuỗi -> cùng hash (client retry có thể serialize khác thứ tự key).
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'object' && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
    return canonicalJson((value as { toJSON: () => unknown }).toJSON());
  }
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`;
}

// Dấu vân tay của request (method + path + body chuẩn hóa) để phát hiện key bị dùng lại cho request khác.
// Mật khẩu xác nhận không vào dấu vân tay: SHA-256 lưu trong DB bị dò ngược dễ hơn nhiều so với Argon2.
export function computeRequestHash(method: string, path: string, body: unknown): string {
  const hashed =
    typeof body === 'object' && body !== null && 'password' in body
      ? { ...body, password: undefined }
      : body;
  const payload = `${method.toUpperCase()}\n${path}\n${canonicalJson(hashed ?? null)}`;
  return createHash('sha256').update(payload).digest('hex');
}
