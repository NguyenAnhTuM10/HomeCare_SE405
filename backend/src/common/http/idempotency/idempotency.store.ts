/**
 * Tầng Repository của idempotency: nơi DUY NHẤT đọc/ghi bảng `idempotency_keys`.
 * Được IdempotencyInterceptor gọi (interceptor -> store -> Prisma). PR vá bảo mật (fix/route-access-and-idempotency).
 * Vì sao Postgres mà không phải RAM: hệ thống chạy nhiều replica API sau Nginx; request gốc và request
 * retry có thể rơi vào hai replica khác nhau, nên trạng thái khóa phải nằm ở nơi dùng chung (CLAUDE.md luật 6).
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

// Key sống 24h: đủ cho client retry, sau đó dòng hết hạn và key được dùng lại như mới.
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface IdempotencyAcquireInput {
  userId: string;
  scope: string;
  key: string;
  requestHash: string;
  ttlMs?: number;
}

export type IdempotencyAcquireResult =
  | { state: 'acquired' }
  | { state: 'in_progress' }
  | { state: 'key_reused' }
  | { state: 'replay'; responseStatus: number; responseBody: unknown };

export interface IdempotencyCompleteInput {
  userId: string;
  scope: string;
  key: string;
  requestHash: string;
  responseStatus: number;
  responseBody: unknown;
}

export interface IdempotencyReleaseInput {
  userId: string;
  scope: string;
  key: string;
  requestHash: string;
}

/**
 * Persistence layer for `idempotency_keys`. Only this store queries the table so every
 * replica shares consistent lock/replay state in Postgres with zero in-memory state.
 *
 * TODO(HC-86): Add a scheduled worker job to clean up expired `idempotency_keys` rows.
 */
@Injectable()
export class IdempotencyStore {
  constructor(private readonly prisma: PrismaService) {}

  // Giành khóa cho (user, scope, key). Trả 1 trong 4 trạng thái: acquired / in_progress / key_reused / replay.
  async acquire(input: IdempotencyAcquireInput): Promise<IdempotencyAcquireResult> {
    const ttlMs = input.ttlMs ?? IDEMPOTENCY_TTL_MS;

    // Vòng lặp tối đa 2 lần: chỉ để xử lý cửa sổ hiếm khi dòng biến mất/hết hạn giữa INSERT và SELECT.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ttlMs);

      // Atomic claim: insert a new in-progress row, or overwrite an expired one in the same
      // row lock so multiple replicas cannot race between expiry check and insert.
      // Tiếng Việt: một câu SQL duy nhất `INSERT ... ON CONFLICT ... DO UPDATE ... WHERE expires_at < now`.
      //  - Chưa có dòng: INSERT thành công -> ta giữ khóa (response_status = NULL nghĩa là "đang xử lý").
      //  - Đã có dòng còn hạn: WHERE sai nên không update, RETURNING rỗng -> ta KHÔNG giành được.
      //  - Đã có dòng hết hạn: bị ghi đè như key mới (nhánh "expired").
      // Làm trong một câu lệnh (Postgres khóa dòng) nên hai replica cùng tới một lúc chỉ một bên thắng;
      // tách thành SELECT rồi INSERT sẽ bị race (cả hai cùng thấy "chưa có").
      const claimed = await this.prisma.$queryRaw<Array<{ acquired: boolean }>>`
        INSERT INTO "idempotency_keys" (
          "user_id",
          "scope",
          "key",
          "request_hash",
          "response_status",
          "response_body",
          "created_at",
          "expires_at"
        )
        VALUES (
          ${input.userId}::uuid,
          ${input.scope},
          ${input.key},
          ${input.requestHash},
          NULL,
          NULL,
          ${now},
          ${expiresAt}
        )
        ON CONFLICT ("user_id", "scope", "key") DO UPDATE
          SET "request_hash" = EXCLUDED."request_hash",
              "response_status" = NULL,
              "response_body" = NULL,
              "created_at" = EXCLUDED."created_at",
              "expires_at" = EXCLUDED."expires_at"
          WHERE "idempotency_keys"."expires_at" < ${now}
        RETURNING true AS "acquired"
      `;

      // RETURNING có dòng = ta thắng cuộc đua -> nhánh ACQUIRED.
      if (claimed.length > 0) {
        return { state: 'acquired' };
      }

      // Không thắng: đọc dòng đang tồn tại để biết là replay, in_progress hay key_reused.
      const existing = await this.prisma.idempotencyKey.findUnique({
        where: {
          userId_scope_key: {
            userId: input.userId,
            scope: input.scope,
            key: input.key,
          },
        },
      });

      // Row vanished (holder errored and released) or expired right between INSERT and SELECT -> retry once.
      if (!existing || existing.expiresAt < now) {
        continue;
      }

      // Cùng key nhưng hash request khác -> nhánh KEY_REUSED (client dùng lại key cho việc khác).
      if (existing.requestHash !== input.requestHash) {
        return { state: 'key_reused' };
      }

      // Cùng request, chưa có response (response_status NULL) -> nhánh IN_PROGRESS (đang chạy ở nơi khác).
      if (existing.responseStatus === null) {
        return { state: 'in_progress' };
      }

      // Cùng request và đã có response -> nhánh REPLAY: trả lại kết quả đã lưu.
      return {
        state: 'replay',
        responseStatus: existing.responseStatus,
        responseBody: existing.responseBody,
      };
    }

    // Hai lần thử vẫn không rõ trạng thái (tranh chấp liên tục): từ chối an toàn, bảo client thử lại sau.
    return { state: 'in_progress' };
  }

  // Ghi response vào dòng khóa sau khi handler thành công. Điều kiện response_status IS NULL + cùng hash
  // đảm bảo chỉ chủ khóa hiện tại mới ghi được, không ghi đè kết quả đã hoàn tất hay dòng của người khác.
  async complete(input: IdempotencyCompleteInput): Promise<void> {
    await this.prisma.idempotencyKey.updateMany({
      where: {
        userId: input.userId,
        scope: input.scope,
        key: input.key,
        requestHash: input.requestHash,
        responseStatus: null,
      },
      data: {
        responseStatus: input.responseStatus,
        responseBody: toStoredJson(input.responseBody),
      },
    });
  }

  // Xóa dòng khóa khi handler lỗi để client thử lại cùng key. Chỉ xóa dòng CHƯA hoàn tất (response_status
  // IS NULL): không bao giờ xóa response đã lưu, nếu không retry sau đó sẽ chạy lại handler (trùng).
  async release(input: IdempotencyReleaseInput): Promise<void> {
    await this.prisma.idempotencyKey.deleteMany({
      where: {
        userId: input.userId,
        scope: input.scope,
        key: input.key,
        requestHash: input.requestHash,
        responseStatus: null,
      },
    });
  }
}

// Chuyển body thành JSON hợp lệ cho cột JSONB (Date, undefined... qua JSON.stringify); undefined -> NULL của DB.
function toStoredJson(value: unknown): Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue {
  if (value === undefined) return Prisma.DbNull;
  if (value === null) return Prisma.JsonNull;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
