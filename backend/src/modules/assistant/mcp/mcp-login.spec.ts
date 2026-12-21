import { loginAsCustomer, mcpEnvSchema, type McpEnv } from './mcp-login';

const env: McpEnv = {
  MCP_EMAIL: 'khach@homecare.local',
  MCP_PASSWORD: 'mat-khau-bi-mat',
  MCP_API_URL: 'http://localhost:4000/api/v1/',
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('mcpEnvSchema', () => {
  it('needs the email and password and defaults the API address', () => {
    expect(mcpEnvSchema.parse({ MCP_EMAIL: 'a@b.vn', MCP_PASSWORD: 'x' })).toEqual({
      MCP_EMAIL: 'a@b.vn',
      MCP_PASSWORD: 'x',
      MCP_API_URL: 'http://localhost:4000/api/v1',
    });
    expect(mcpEnvSchema.safeParse({ MCP_EMAIL: 'a@b.vn' }).success).toBe(false);
    expect(mcpEnvSchema.safeParse({ MCP_PASSWORD: 'x' }).success).toBe(false);
  });

  it('sends the password over plain http only to this machine', () => {
    const withUrl = (url: string) =>
      mcpEnvSchema.safeParse({ MCP_EMAIL: 'a@b.vn', MCP_PASSWORD: 'x', MCP_API_URL: url }).success;
    expect(withUrl('http://127.0.0.1:4000/api/v1')).toBe(true);
    expect(withUrl('https://api.homecare.vn/api/v1')).toBe(true);
    expect(withUrl('http://api.homecare.vn/api/v1')).toBe(false);
  });
});

describe('loginAsCustomer', () => {
  const tokens = { verifyAccessToken: jest.fn() };

  beforeEach(() => tokens.verifyAccessToken.mockReset());

  it('logs in through the API and takes the customer from the verified token', async () => {
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse(200, { accessToken: 'jwt' }));
    tokens.verifyAccessToken.mockResolvedValue({ sub: 'u1', role: 'CUSTOMER', sid: 's1' });

    await expect(loginAsCustomer(env, tokens, fetchFn)).resolves.toEqual({
      userId: 'u1',
      sessionId: 's1',
    });
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:4000/api/v1/auth/login');
    expect(JSON.parse(init.body as string)).toEqual({
      identifier: 'khach@homecare.local',
      password: 'mat-khau-bi-mat',
    });
    expect(tokens.verifyAccessToken).toHaveBeenCalledWith('jwt');
  });

  it('reports a refused login without the password', async () => {
    const fetchFn = jest
      .fn()
      .mockResolvedValue(jsonResponse(401, { message: 'Sai email hoặc mật khẩu' }));

    const error = (await loginAsCustomer(env, tokens, fetchFn).catch((e: unknown) => e)) as Error;

    expect(error.message).toBe('Đăng nhập MCP thất bại (HTTP 401): Sai email hoặc mật khẩu');
    expect(error.message).not.toContain(env.MCP_PASSWORD);
    expect(tokens.verifyAccessToken).not.toHaveBeenCalled();
  });

  it('refuses a technician or admin account', async () => {
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse(200, { accessToken: 'jwt' }));
    tokens.verifyAccessToken.mockResolvedValue({ sub: 't1', role: 'TECHNICIAN', sid: 's1' });

    await expect(loginAsCustomer(env, tokens, fetchFn)).rejects.toThrow(
      'MCP chỉ chạy với tài khoản khách hàng',
    );
  });

  it('refuses a token this backend did not sign', async () => {
    const fetchFn = jest.fn().mockResolvedValue(jsonResponse(200, { accessToken: 'forged' }));
    tokens.verifyAccessToken.mockRejectedValue(new Error('Phiên đăng nhập đã hết hạn'));

    await expect(loginAsCustomer(env, tokens, fetchFn)).rejects.toThrow(
      'Phiên đăng nhập đã hết hạn',
    );
  });
});
