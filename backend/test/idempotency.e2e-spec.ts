import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse } from '@homecare/shared';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppException } from '../src/common/http/app.exception';
import { Idempotent } from '../src/common/http/idempotency';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { Authenticated, CurrentUser, type AuthenticatedUser } from '../src/modules/identity';

const API = '/api/v1';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Test e2e cho Idempotency-Key trên Postgres thật: replay, đồng thời, tái dùng key, lỗi handler, hết hạn.
 * PR vá bảo mật (fix/route-access-and-idempotency).
 */

// Controller giả chỉ dùng trong test: đếm số lần handler thật sự chạy (`runs`) để chứng minh "chỉ chạy một lần".
/** Thời gian handler test giữ request ở trạng thái "đang xử lý" (ca 2 request đồng thời). */
const SLOW_HANDLER_MS = 250;

@Controller('test-idempotency')
class TestIdempotencyController {
  runs = 0;

  constructor(private readonly prisma: PrismaService) {}

  @Authenticated()
  @Idempotent('test')
  @Post('charge')
  async charge(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { tag: string; amount: number; slow?: boolean; shouldFail?: boolean },
  ) {
    this.runs += 1;
    const run = this.runs;

    // Độ trễ cố định trong code (không lấy từ body) để giữ request đầu "đang xử lý" khi test chạy song song;
    // lấy số ms từ request sẽ bị CodeQL coi là cho phép người gọi tự đặt thời gian chờ (js/resource-exhaustion).
    if (body.slow) {
      await new Promise((resolve) => setTimeout(resolve, SLOW_HANDLER_MS));
    }

    if (body.shouldFail) {
      throw AppException.conflict('CONFLICT', 'Lỗi thử nghiệm idempotency');
    }

    await this.prisma.auditLog.create({
      data: {
        action: 'test.idempotency',
        entityType: 'test_idempotency',
        entityId: body.tag,
        actorId: user.id,
        actorRole: user.role,
      },
    });

    return { tag: body.tag, amount: body.amount, run };
  }

  @Authenticated()
  @Idempotent('test-custom-code')
  @HttpCode(HttpStatus.OK)
  @Post('confirm')
  confirm(@Body() body: { tag: string }) {
    this.runs += 1;
    return { confirmed: body.tag, run: this.runs };
  }
}

describe('Idempotency (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let controller: TestIdempotencyController;
  let aliceToken: string;
  let aliceId: string;
  let bobToken: string;

  const registerUser = async () => {
    const res = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({
        fullName: 'Idempotency Tester',
        email: `idem-${unique()}@example.com`,
        password: 'Secret123',
      })
      .expect(201);
    return res.body as AuthResponse;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestIdempotencyController],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();

    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    controller = app.get(TestIdempotencyController);

    const alice = await registerUser();
    aliceToken = alice.accessToken;
    aliceId = alice.user.id;
    bobToken = (await registerUser()).accessToken;
  });

  beforeEach(() => {
    controller.runs = 0;
  });

  afterAll(async () => {
    await app.close();
  });

  // Thiếu hoặc sai định dạng key -> 400, handler không chạy.
  it('rejects missing or invalid Idempotency-Key with 400 IDEMPOTENCY_KEY_REQUIRED', async () => {
    const missing = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ tag: `missing-${unique()}`, amount: 50_000 })
      .expect(400);
    expect(missing.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const shortKey = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', 'abc123')
      .send({ tag: `short-${unique()}`, amount: 50_000 })
      .expect(400);
    expect(shortKey.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const badChars = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', 'bad key with spaces!')
      .send({ tag: `chars-${unique()}`, amount: 50_000 })
      .expect(400);
    expect(badChars.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    expect(controller.runs).toBe(0);
  });

  // Gửi lại cùng key + cùng body: nhận lại response cũ, handler chỉ chạy 1 lần (nhánh replay).
  it('replays the original status and body once and executes the handler only once', async () => {
    const key = `idem-replay-${unique()}`;
    const tag = `tag-${unique()}`;

    const first = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send({ tag, amount: 120_000 })
      .expect(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(first.body).toEqual({ tag, amount: 120_000, run: 1 });

    // Send again with reordered JSON keys — canonical hash must match
    const second = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send({ amount: 120_000, tag })
      .expect(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);

    expect(controller.runs).toBe(1);
    const dbRows = await prisma.auditLog.count({
      where: { entityType: 'test_idempotency', entityId: tag },
    });
    expect(dbRows).toBe(1);
  });

  // Replay phải trả đúng status gốc (200 do @HttpCode), không bị đổi thành 201 mặc định của POST.
  it('preserves custom @HttpCode status on replay', async () => {
    const key = `idem-200-${unique()}`;
    const tag = `confirm-${unique()}`;

    const first = await request(http)
      .post(`${API}/test-idempotency/confirm`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send({ tag })
      .expect(200);
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const second = await request(http)
      .post(`${API}/test-idempotency/confirm`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send({ tag })
      .expect(200);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);
    expect(controller.runs).toBe(1);
  });

  // Cùng key nhưng body khác -> 409 KEY_REUSED (nhánh key_reused, nhờ request hash).
  it('rejects reusing the same key with a different body (409 IDEMPOTENCY_KEY_REUSED)', async () => {
    const key = `idem-reuse-${unique()}`;
    const tag = `reuse-${unique()}`;

    await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send({ tag, amount: 100_000 })
      .expect(201);

    const conflict = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send({ tag, amount: 200_000 })
      .expect(409);

    expect(conflict.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(controller.runs).toBe(1);
  });

  // Ca đồng thời: hai request cùng key gửi cùng lúc, chỉ một bên chạy handler (INSERT ... ON CONFLICT nguyên tử).
  it('handles concurrent requests with the same key: one executes, the other gets 409 IDEMPOTENCY_IN_PROGRESS or replay', async () => {
    const key = `idem-conc-${unique()}`;
    const tag = `conc-${unique()}`;
    const payload = { tag, amount: 80_000, slow: true };

    const req1 = request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send(payload);

    // Slight stagger ensures req1 acquires the Postgres lock row while still in-flight
    await new Promise((resolve) => setTimeout(resolve, 40));

    const req2 = request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send(payload);

    const [res1, res2] = await Promise.all([req1, req2]);
    const statuses = [res1.status, res2.status].sort((a, b) => a - b);

    expect(statuses[0]).toBe(201);
    if (statuses[1] === 409) {
      const conflictRes = res1.status === 409 ? res1 : res2;
      expect(conflictRes.body.code).toBe('IDEMPOTENCY_IN_PROGRESS');
    } else {
      expect(statuses[1]).toBe(201);
    }

    expect(controller.runs).toBe(1);
    const dbRows = await prisma.auditLog.count({
      where: { entityType: 'test_idempotency', entityId: tag },
    });
    expect(dbRows).toBe(1);
  });

  // Hai user dùng cùng chuỗi key không đụng nhau (khóa theo user_id), chống xem/phát lại response của người khác.
  it('isolates idempotency keys per user', async () => {
    const sharedKey = `idem-shared-${unique()}`;
    const tagA = `user-a-${unique()}`;
    const tagB = `user-b-${unique()}`;

    const resA = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', sharedKey)
      .send({ tag: tagA, amount: 50_000 })
      .expect(201);

    const resB = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${bobToken}`)
      .set('Idempotency-Key', sharedKey)
      .send({ tag: tagB, amount: 75_000 })
      .expect(201);

    expect(resA.headers['idempotent-replayed']).toBeUndefined();
    expect(resB.headers['idempotent-replayed']).toBeUndefined();
    expect(controller.runs).toBe(2);
  });

  // Handler lỗi -> dòng khóa bị gỡ (release) để retry cùng key chạy lại được, không kẹt in_progress.
  it('deletes the lock row when the handler throws so the client can retry with the same key', async () => {
    const key = `idem-retry-${unique()}`;
    const tag = `retry-${unique()}`;

    const failed = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send({ tag, amount: 90_000, shouldFail: true })
      .expect(409);
    expect(failed.body.code).toBe('CONFLICT');

    const retried = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send({ tag, amount: 90_000 })
      .expect(201);
    expect(retried.headers['idempotent-replayed']).toBeUndefined();
    expect(retried.body).toEqual({ tag, amount: 90_000, run: 2 });
    expect(controller.runs).toBe(2);
  });

  // Nhánh expired: dòng quá hạn bị ghi đè như key mới (test ép expiresAt về quá khứ).
  it('overwrites an expired idempotency row as if it were new', async () => {
    const key = `idem-exp-${unique()}`;
    const tag1 = `exp-1-${unique()}`;
    const tag2 = `exp-2-${unique()}`;

    await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send({ tag: tag1, amount: 60_000 })
      .expect(201);

    await prisma.idempotencyKey.update({
      where: {
        userId_scope_key: { userId: aliceId, scope: 'test', key },
      },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const afterExpiry = await request(http)
      .post(`${API}/test-idempotency/charge`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .set('Idempotency-Key', key)
      .send({ tag: tag2, amount: 99_000 })
      .expect(201);

    expect(afterExpiry.headers['idempotent-replayed']).toBeUndefined();
    expect(afterExpiry.body).toEqual({ tag: tag2, amount: 99_000, run: 2 });
    expect(controller.runs).toBe(2);
  });
});
