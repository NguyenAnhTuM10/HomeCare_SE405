import type { AccessTokenClaims, ApiErrorBody, AuthResponse } from '@homecare/shared';
import { z } from 'zod';
import type { McpCustomer } from './assistant-mcp.server';

/**
 * Settings of the MCP process, from its environment (Claude Desktop `env` or `backend/.env`).
 * Read here and not in `env.schema.ts`: only this process needs them, so the shared kernel stays untouched.
 */
export const mcpEnvSchema = z.object({
  MCP_EMAIL: z.string().trim().min(3, 'Thiếu MCP_EMAIL'),
  MCP_PASSWORD: z.string().min(1, 'Thiếu MCP_PASSWORD'),
  /** The running API, with its `/api/v1` prefix. Plain http only on this machine: the password travels in it */
  MCP_API_URL: z
    .url({ protocol: /^https?$/ })
    .refine(
      (url) => {
        const { protocol, hostname } = new URL(url);
        return protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
      },
      { message: 'MCP_API_URL phải dùng https khi không chạy trên máy này' },
    )
    .default('http://localhost:4000/api/v1'),
});

export type McpEnv = z.infer<typeof mcpEnvSchema>;

/** The part of `TokenService` the login needs */
export interface AccessTokenVerifier {
  verifyAccessToken(token: string): Promise<AccessTokenClaims>;
}

const LOGIN_TIMEOUT_MS = 10_000;

/**
 * Logs in through the real `POST /auth/login` (password check, lockout, account status), then verifies the
 * returned token with this backend's own secret, so a wrong `MCP_API_URL` cannot hand us another user's id.
 * Only a customer account is accepted: the tools act for one real customer. The password is sent once and never
 * logged; error messages carry the HTTP status and the API message only.
 */
export async function loginAsCustomer(
  env: McpEnv,
  tokens: AccessTokenVerifier,
  fetchFn: typeof fetch = fetch,
): Promise<McpCustomer> {
  const response = await fetchFn(`${env.MCP_API_URL.replace(/\/+$/, '')}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: env.MCP_EMAIL, password: env.MCP_PASSWORD }),
    signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as Partial<ApiErrorBody> | null;
    throw new Error(
      `Đăng nhập MCP thất bại (HTTP ${response.status})${body?.message ? `: ${body.message}` : ''}`,
    );
  }

  const { accessToken } = (await response.json()) as AuthResponse;
  const claims = await tokens.verifyAccessToken(accessToken);
  if (claims.role !== 'CUSTOMER') {
    throw new Error('MCP chỉ chạy với tài khoản khách hàng');
  }
  return { userId: claims.sub, sessionId: claims.sid };
}
