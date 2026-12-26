import {
  HttpCode,
  HttpStatus,
  Post,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';
import { AppException } from '../app.exception';
import {
  IdempotencyInterceptor,
  canonicalJson,
  computeRequestHash,
} from './idempotency.interceptor';
import type { IdempotencyStore } from './idempotency.store';
import { Idempotent } from './idempotent.decorator';

// Unit test cho interceptor idempotency với store giả (không cần DB): kiểm 4 nhánh và việc release khi lỗi.

describe('canonicalJson & computeRequestHash', () => {
  it('không đưa mật khẩu vào dấu vân tay', () => {
    const hash = (body: unknown) => computeRequestHash('POST', '/api/v1/orders/wallet', body);
    expect(hash({ amount: 1, password: 'a' })).toBe(hash({ amount: 1 }));
    expect(hash({ amount: 1, password: 'a' })).not.toBe(hash({ amount: 2, password: 'a' }));
  });

  it('produces identical hashes regardless of object key order at any depth', () => {
    const a = { serviceId: 's1', meta: { z: 2, a: [1, { d: true, c: false }] } };
    const b = { meta: { a: [1, { c: false, d: true }], z: 2 }, serviceId: 's1' };

    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(computeRequestHash('POST', '/api/v1/bookings', a)).toBe(
      computeRequestHash('post', '/api/v1/bookings', b),
    );
  });

  it('preserves array order and distinguishes different paths or bodies', () => {
    const h1 = computeRequestHash('POST', '/api/v1/bookings', { items: [1, 2] });
    const h2 = computeRequestHash('POST', '/api/v1/bookings', { items: [2, 1] });
    const h3 = computeRequestHash('POST', '/api/v1/payments', { items: [1, 2] });

    expect(h1).not.toBe(h2);
    expect(h1).not.toBe(h3);
  });
});

describe('IdempotencyInterceptor', () => {
  class DummyController {
    @Post('normal')
    normal() {}

    @Idempotent('booking:create')
    @Post('idempotent')
    createBooking() {}

    @Idempotent('payment:create')
    @HttpCode(200)
    @Post('confirm')
    confirmPayment() {}
  }

  let store: jest.Mocked<Pick<IdempotencyStore, 'acquire' | 'complete' | 'release'>>;
  let interceptor: IdempotencyInterceptor;

  beforeEach(() => {
    store = {
      acquire: jest.fn(),
      complete: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
    };
    interceptor = new IdempotencyInterceptor(new Reflector(), store as unknown as IdempotencyStore);
  });

  function makeContext(
    methodName: keyof DummyController,
    reqOverrides: Record<string, unknown> = {},
  ) {
    const headers: Record<string, string> = {};
    let statusCode = 200;
    const req = {
      method: 'POST',
      path: `/api/v1/${methodName}`,
      headers: { 'idempotency-key': 'valid-key-123456' },
      body: { amount: 100_000 },
      user: { id: '01930000-0000-7000-8000-000000000001' },
      ...reqOverrides,
    };
    const res: {
      setHeader: jest.Mock<void, [string, string]>;
      status: jest.Mock<unknown, [number]>;
    } = {
      setHeader: jest.fn((k: string, v: string) => {
        headers[k.toLowerCase()] = v;
      }),
      status: jest.fn((code: number) => {
        statusCode = code;
        return res;
      }),
    };
    const ctx = {
      getType: () => 'http',
      getClass: () => DummyController,
      getHandler: () => DummyController.prototype[methodName],
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => res,
      }),
    } as unknown as ExecutionContext;
    return { ctx, res, getHeaders: () => headers, getStatusCode: () => statusCode };
  }

  it('passes through when route has no @Idempotent decorator', async () => {
    const { ctx } = makeContext('normal', { headers: {} });
    const next: CallHandler = { handle: () => of({ ok: true }) };
    const result = await lastValueFrom(await interceptor.intercept(ctx, next));

    expect(result).toEqual({ ok: true });
    expect(store.acquire).not.toHaveBeenCalled();
  });

  it.each([undefined, 'short', 'a'.repeat(129), 'invalid space!', ['dup-1', 'dup-2']])(
    'rejects missing or malformed Idempotency-Key (%p) with 400 IDEMPOTENCY_KEY_REQUIRED',
    async (headerVal) => {
      const { ctx } = makeContext('createBooking', {
        headers: headerVal === undefined ? {} : { 'idempotency-key': headerVal },
      });
      const next: CallHandler = { handle: () => of({ ok: true }) };

      await expect(interceptor.intercept(ctx, next)).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
      });
      try {
        await interceptor.intercept(ctx, next);
      } catch (err) {
        expect((err as AppException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
      }
      expect(store.acquire).not.toHaveBeenCalled();
    },
  );

  it('acquires, invokes handler, and saves 201 response for @Post()', async () => {
    store.acquire.mockResolvedValue({ state: 'acquired' });
    const { ctx } = makeContext('createBooking');
    const next: CallHandler = { handle: () => of({ bookingId: 'b1' }) };

    const result = await lastValueFrom(await interceptor.intercept(ctx, next));

    expect(result).toEqual({ bookingId: 'b1' });
    expect(store.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'booking:create',
        key: 'valid-key-123456',
        responseStatus: 201,
        responseBody: { bookingId: 'b1' },
      }),
    );
  });

  it('saves explicit @HttpCode(200) status', async () => {
    store.acquire.mockResolvedValue({ state: 'acquired' });
    const { ctx } = makeContext('confirmPayment');
    const next: CallHandler = { handle: () => of({ confirmed: true }) };

    await lastValueFrom(await interceptor.intercept(ctx, next));

    expect(store.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'payment:create',
        responseStatus: 200,
      }),
    );
  });

  it('replays stored response without calling handler and sets Idempotent-Replayed header', async () => {
    store.acquire.mockResolvedValue({
      state: 'replay',
      responseStatus: 201,
      responseBody: { bookingId: 'b1' },
    });
    const { ctx, getHeaders, getStatusCode } = makeContext('createBooking');
    const handle = jest.fn(() => of({ bookingId: 'should-not-run' }));

    const result = await lastValueFrom(await interceptor.intercept(ctx, { handle }));

    expect(handle).not.toHaveBeenCalled();
    expect(result).toEqual({ bookingId: 'b1' });
    expect(getStatusCode()).toBe(201);
    expect(getHeaders()['idempotent-replayed']).toBe('true');
  });

  it('throws 409 IDEMPOTENCY_IN_PROGRESS when another request is running', async () => {
    store.acquire.mockResolvedValue({ state: 'in_progress' });
    const { ctx } = makeContext('createBooking');
    const handle = jest.fn(() => of({ ok: true }));

    await expect(interceptor.intercept(ctx, { handle })).rejects.toMatchObject({
      code: 'IDEMPOTENCY_IN_PROGRESS',
    });
    expect(handle).not.toHaveBeenCalled();
  });

  it('throws 409 IDEMPOTENCY_KEY_REUSED when key is reused with different request', async () => {
    store.acquire.mockResolvedValue({ state: 'key_reused' });
    const { ctx } = makeContext('createBooking');
    const handle = jest.fn(() => of({ ok: true }));

    await expect(interceptor.intercept(ctx, { handle })).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
    expect(handle).not.toHaveBeenCalled();
  });

  it('releases the key when the handler throws an error', async () => {
    store.acquire.mockResolvedValue({ state: 'acquired' });
    const { ctx } = makeContext('createBooking');
    const boom = AppException.conflict('CONFLICT', 'Lỗi thử nghiệm');
    const next: CallHandler = { handle: () => throwError(() => boom) };

    await expect(lastValueFrom(await interceptor.intercept(ctx, next))).rejects.toBe(boom);
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.release).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'booking:create',
        key: 'valid-key-123456',
      }),
    );
  });
});
