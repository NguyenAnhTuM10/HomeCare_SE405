/// <reference types="jest" />
import type { AuthResponse, AuthUser } from '@homecare/shared';
import * as SecureStore from 'expo-secure-store';
import { api, register, restoreSession, signIn } from './api-client';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { hostUri: '127.0.0.1:8081' } },
}));

jest.mock('expo-secure-store', () => ({
  __esModule: true,
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const REFRESH_TOKEN_KEY = 'homecare.refresh_token';

function appUser(role: AuthUser['role']): AuthUser {
  return {
    id: 'user-1',
    email: 'khang@example.com',
    fullName: 'Khang',
    role,
    technicianCode: null,
  };
}

function authResponse(role: AuthUser['role']): AuthResponse {
  return {
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    expiresIn: 900,
    user: appUser(role),
  };
}

function respond(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as Response;
}

describe('api-client session policy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The client calls .catch() on these promises, so every mock must return one.
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
    jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
    jest.mocked(SecureStore.deleteItemAsync).mockResolvedValue(undefined);
  });

  it('rejects an admin sign-in before storing any token', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(respond(200, authResponse('ADMIN')))
      .mockResolvedValueOnce(respond(204));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(
      signIn({ identifier: 'admin@homecare.test', password: 'Secret123' }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    // Nothing reached the keychain that a killed app could reopen ...
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    // ... and the session the API had just issued was revoked.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toContain('/auth/logout');
  });

  it('discards an admin refresh token instead of restoring a session', async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce('admin-refresh');
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce(respond(200, authResponse('ADMIN'))) as unknown as typeof fetch;

    await expect(restoreSession()).resolves.toBeNull();

    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(REFRESH_TOKEN_KEY);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('restores a customer session and persists the rotated token', async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce('old-refresh');
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce(respond(200, authResponse('CUSTOMER'))) as unknown as typeof fetch;

    await expect(restoreSession()).resolves.toMatchObject({ role: 'CUSTOMER' });

    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(REFRESH_TOKEN_KEY, 'refresh-token');
  });

  it('vẫn gia hạn được phiên khi kho khóa không lưu được token', async () => {
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('unavailable'));
    const fetchMock = jest.fn().mockResolvedValue(respond(200, authResponse('CUSTOMER')));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await signIn({ identifier: 'khang@example.com', password: 'Secret123' });
    await expect(restoreSession()).resolves.toMatchObject({ role: 'CUSTOMER' });

    // Kho khóa trống, nên token gửi đi phải là token vừa được cấp và giữ trong bộ nhớ.
    const request = fetchMock.mock.calls[1]?.[1] as { body: string };
    expect(JSON.parse(request.body)).toEqual({ refreshToken: 'refresh-token' });
  });

  it('keeps the refresh token when the API is temporarily unavailable (503)', async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce('customer-refresh');
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        respond(503, { code: 'INTERNAL', message: 'Tạm thời không khả dụng' }),
      ) as unknown as typeof fetch;

    await expect(restoreSession()).resolves.toBeNull();

    // The session survives so the user can simply try again later.
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('keeps the booking body and idempotency key when retrying after a token refresh', async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce('customer-refresh');
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(respond(401))
      .mockResolvedValueOnce(respond(200, authResponse('CUSTOMER')))
      .mockResolvedValueOnce(respond(201, { code: 'HC-123' }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const body = { serviceId: 'service-id', addressId: 'address-id' };
    const idempotencyKey = 'booking-request-1';

    await expect(api('/bookings', { method: 'POST', body, idempotencyKey })).resolves.toEqual({
      code: 'HC-123',
    });
    const requestInit = {
      method: 'POST',
      headers: expect.objectContaining({ 'Idempotency-Key': idempotencyKey }),
      body: JSON.stringify(body),
    };
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/\/bookings$/),
      expect.objectContaining(requestInit),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      expect.stringMatching(/\/bookings$/),
      expect.objectContaining(requestInit),
    );
  });
});

it('keeps the payment idempotency key when refreshing after a 401', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce('customer-refresh');
  jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
  const fetchMock = jest
    .fn()
    .mockResolvedValueOnce(respond(401))
    .mockResolvedValueOnce(respond(200, authResponse('CUSTOMER')))
    .mockResolvedValueOnce(respond(201, { paymentId: 'created' }));
  globalThis.fetch = fetchMock as unknown as typeof fetch;

  await expect(
    api('/payments', {
      method: 'POST',
      body: { bookingId: 'booking-id', returnTo: 'MOBILE' },
      idempotencyKey: 'checkout-key',
    }),
  ).resolves.toMatchObject({ paymentId: 'created' });

  for (const index of [0, 2]) {
    const [, req] = fetchMock.mock.calls[index]!;
    expect(req.headers['Idempotency-Key']).toBe('checkout-key');
    expect(req.body).toBe('{"bookingId":"booking-id","returnTo":"MOBILE"}');
  }
});

it('thao tác thành công với thân rỗng không bị báo lỗi', async () => {
  globalThis.fetch = jest.fn().mockResolvedValueOnce(respond(201)) as unknown as typeof fetch;
  await expect(api('/orders/purchases/id/confirm', { method: 'POST' })).resolves.toBeUndefined();
});

/** Lượt gửi tệp giả: ghi lại yêu cầu rồi trả lần lượt từng kết quả; 0 là đứt mạng. */
function fakeUploads(...replies: { status: number; body?: unknown }[]) {
  const sent: { url: string; headers: Record<string, string>; body: unknown }[] = [];
  class FakeRequest {
    status = 0;
    responseText = '';
    onload = () => {};
    onerror = () => {};
    onabort = () => {};
    private readonly entry = {
      url: '',
      headers: {} as Record<string, string>,
      body: undefined as unknown,
    };
    open(_method: string, url: string) {
      this.entry.url = url;
    }
    setRequestHeader(name: string, value: string) {
      this.entry.headers[name] = value;
    }
    abort() {
      this.onabort();
    }
    send(body: unknown) {
      sent.push({ ...this.entry, body });
      const reply = replies.shift()!;
      this.status = reply.status;
      this.responseText = reply.body === undefined ? '' : JSON.stringify(reply.body);
      if (reply.status) this.onload();
      else this.onerror();
    }
  }
  globalThis.XMLHttpRequest = FakeRequest as unknown as typeof XMLHttpRequest;
  return sent;
}

// fetch của Expo SDK 58 ném lỗi khi FormData chứa ảnh dạng { uri }, nên máy thật không gửi được ảnh nào.
describe('gửi ảnh (FormData)', () => {
  const photo = () => {
    const body = new FormData();
    body.append('photo', 'ảnh');
    return body;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
    globalThis.fetch = jest
      .fn()
      .mockRejectedValue(
        new Error('Unsupported FormDataPart implementation'),
      ) as unknown as typeof fetch;
  });

  it('không đi qua fetch và để hệ thống tự đặt Content-Type kèm boundary', async () => {
    const sent = fakeUploads({ status: 201, body: { photoKey: 'k1' } });
    const body = photo();
    await expect(api('/community/photos', { method: 'POST', body })).resolves.toEqual({
      photoKey: 'k1',
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(sent[0]!.url).toContain('/community/photos');
    expect(sent[0]!.body).toBe(body);
    expect(sent[0]!.headers).toMatchObject({ 'x-client-type': 'mobile' });
    expect(sent[0]!.headers).not.toHaveProperty('Content-Type');
  });

  it('hết hạn phiên thì gia hạn rồi gửi lại ảnh một lần', async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce('customer-refresh');
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce(respond(200, authResponse('CUSTOMER'))) as unknown as typeof fetch;
    const sent = fakeUploads({ status: 401 }, { status: 204 });
    await expect(api('/x', { method: 'PUT', body: photo() })).resolves.toBeUndefined();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.headers.Authorization).toBe('Bearer access-token');
  });

  it('server từ chối thì giữ nguyên câu báo, chỉ đứt mạng mới báo lỗi mạng', async () => {
    fakeUploads(
      { status: 400, body: { code: 'VALIDATION_FAILED', message: 'Ảnh quá lớn' } },
      { status: 0 },
    );
    await expect(api('/x', { method: 'POST', body: photo() })).rejects.toMatchObject({
      status: 400,
      message: 'Ảnh quá lớn',
    });
    await expect(api('/x', { method: 'POST', body: photo() })).rejects.toMatchObject({
      status: 0,
      message: expect.stringContaining('Không thể kết nối máy chủ'),
    });
  });
});

// HC-88: đăng ký khách lưu phiên như đăng nhập.
describe('register', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
    jest.mocked(SecureStore.deleteItemAsync).mockResolvedValue(undefined);
  });

  it('gửi đúng body tới /auth/register, lưu refresh token và trả user', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(respond(201, authResponse('CUSTOMER')));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const input = { fullName: 'Khang', email: 'khang@example.com', password: 'Matkhau123' };

    await expect(register(input)).resolves.toMatchObject({ role: 'CUSTOMER' });

    const [url, req] = fetchMock.mock.calls[0]!;
    expect(url).toMatch(/\/auth\/register$/);
    expect(req.body).toBe(JSON.stringify(input));
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(REFRESH_TOKEN_KEY, 'refresh-token');
  });

  it('409 ném ApiError và không lưu gì', async () => {
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        respond(409, { code: 'AUTH_EMAIL_TAKEN', message: 'Email đã dùng' }),
      ) as unknown as typeof fetch;

    await expect(
      register({ fullName: 'Khang', email: 'k@example.com', password: 'Matkhau123' }),
    ).rejects.toMatchObject({ status: 409, code: 'AUTH_EMAIL_TAKEN' });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
});
