import { validateEnv } from '../config/env.schema';
import { resolveBootstrapInput } from './bootstrap-database';

const env = {
  BOOTSTRAP_ADMIN_EMAIL: 'Admin@Example.com ',
  BOOTSTRAP_ADMIN_PASSWORD: 'StrongPass123',
  BOOTSTRAP_ADMIN_NAME: '  Quản trị  ',
};

describe('db bootstrap env (HC-114)', () => {
  it('normalizes email/name and accepts a strong password', () => {
    expect(resolveBootstrapInput(env)).toEqual({
      adminEmail: 'admin@example.com',
      adminPassword: 'StrongPass123',
      adminName: 'Quản trị',
      nodeEnv: 'development',
    });
  });

  it('rejects missing email and weak password', () => {
    expect(() => resolveBootstrapInput({ ...env, BOOTSTRAP_ADMIN_EMAIL: 'not-email' })).toThrow(
      /BOOTSTRAP_ADMIN_EMAIL/,
    );
    expect(() => resolveBootstrapInput({ ...env, BOOTSTRAP_ADMIN_PASSWORD: 'short1' })).toThrow(
      /BOOTSTRAP_ADMIN_PASSWORD/,
    );
    expect(() => resolveBootstrapInput({ ...env, BOOTSTRAP_ADMIN_PASSWORD: 'onlyletters' })).toThrow(
      /BOOTSTRAP_ADMIN_PASSWORD/,
    );
  });

  it('refuses default or example admin secrets in production', () => {
    expect(() =>
      resolveBootstrapInput({
        ...env,
        NODE_ENV: 'production',
        BOOTSTRAP_ADMIN_PASSWORD: 'Homecare@123',
      }),
    ).toThrow(/default\/example secret/);
    expect(() =>
      resolveBootstrapInput({
        ...env,
        NODE_ENV: 'production',
        BOOTSTRAP_ADMIN_PASSWORD: 'change-me-now-1234',
      }),
    ).toThrow(/default\/example secret/);
    expect(() =>
      resolveBootstrapInput({
        ...env,
        NODE_ENV: 'production',
        BOOTSTRAP_ADMIN_PASSWORD: 'Strong123',
      }),
    ).toThrow(/at least 12/);
  });

  it('production env validation rejects default JWT/VNPay secrets (AC3)', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://homecare:homecare@localhost:5432/homecare',
      REDIS_URL: 'redis://localhost:6379',
      JWT_ACCESS_SECRET: 'dev-access-secret-change-me-please-32chars',
      VNPAY_HASH_SECRET: 'dev-local-vnpay-secret',
    };
    expect(() => validateEnv(production)).toThrow(/JWT_ACCESS_SECRET/);
    expect(() =>
      validateEnv({
        ...production,
        JWT_ACCESS_SECRET: 'x'.repeat(48),
        COOKIE_SECURE: 'true',
      }),
    ).toThrow(/VNPAY_HASH_SECRET/);
  });
});
