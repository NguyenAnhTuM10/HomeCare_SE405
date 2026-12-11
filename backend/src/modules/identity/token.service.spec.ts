import type { JwtService } from '@nestjs/jwt';
import type Redis from 'ioredis';
import type { AuditService } from '../../common/audit/audit.service';
import type { AppConfig } from '../../common/config/app-config';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { redisKeys } from './identity.types';
import { TokenService, generateRefreshToken, hashRefreshToken } from './token.service';

describe('refresh token helpers', () => {
  it('generates high-entropy, URL-safe tokens', () => {
    const a = generateRefreshToken();
    const b = generateRefreshToken();
    expect(a).not.toEqual(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{64}$/); // 48 random bytes, base64url
  });

  it('stores only a deterministic SHA-256 hash, never the token', () => {
    const token = generateRefreshToken();
    const hash = hashRefreshToken(token);
    expect(hash).toHaveLength(64);
    expect(hash).toEqual(hashRefreshToken(token));
    expect(hash).not.toContain(token);
  });
});

describe('TokenService.publishSessionRevocations', () => {
  function serviceWith(redis: unknown): TokenService {
    const config = { get: jest.fn(() => 900) };
    return new TokenService(
      {} as unknown as JwtService,
      {} as unknown as PrismaService,
      config as unknown as AppConfig,
      { record: jest.fn() } as unknown as AuditService,
      redis as Redis,
    );
  }

  it('writes one revocation marker per session, bounded by the access-token lifetime', async () => {
    const set = jest.fn();
    const redis = { pipeline: () => ({ set, exec: jest.fn(async () => []) }) };

    await serviceWith(redis).publishSessionRevocations(
      ['session-a', 'session-b'],
      'password_reset',
    );

    expect(set).toHaveBeenCalledTimes(2);
    expect(set).toHaveBeenCalledWith(
      redisKeys.revokedSession('session-a'),
      'password_reset',
      'EX',
      900,
    );
  });

  it('never throws when Redis is unavailable: the session is already revoked in Postgres', async () => {
    const redis = {
      pipeline: () => ({
        set: jest.fn(),
        exec: jest.fn(async () => {
          throw new Error('redis down');
        }),
      }),
    };

    await expect(
      serviceWith(redis).publishSessionRevocations(['session-a'], 'password_reset'),
    ).resolves.toBeUndefined();
  });
});
