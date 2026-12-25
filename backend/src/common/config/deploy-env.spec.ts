/** Chỗ nào được có đồ demo: máy dev và staging. Production, hoặc server quên khai báo, thì không. */
import { assertSampleDataAllowed, deployEnvOf } from './deploy-env';

describe('deploy environment', () => {
  it.each([
    [{}, 'local'],
    [{ NODE_ENV: 'development' }, 'local'],
    [{ NODE_ENV: 'test', DEPLOY_ENV: '' }, 'local'],
    [{ NODE_ENV: 'production', DEPLOY_ENV: 'staging' }, 'staging'],
    [{ DEPLOY_ENV: 'staging' }, 'staging'],
    [{ NODE_ENV: 'production' }, 'production'],
    [{ NODE_ENV: 'production', DEPLOY_ENV: '' }, 'production'],
    [{ NODE_ENV: 'development', DEPLOY_ENV: 'production' }, 'production'],
    [{ NODE_ENV: 'development', DEPLOY_ENV: 'stagging' }, 'production'],
  ])('%j là %s', (env, expected) => {
    expect(deployEnvOf(env)).toBe(expected);
  });

  it('chỉ chặn dữ liệu mẫu ở production', () => {
    expect(() => assertSampleDataAllowed({ DEPLOY_ENV: 'staging' })).not.toThrow();
    expect(() => assertSampleDataAllowed({})).not.toThrow();
    expect(() => assertSampleDataAllowed({ NODE_ENV: 'production' })).toThrow('production');
    expect(() => assertSampleDataAllowed({ DEPLOY_ENV: 'production' })).toThrow('production');
  });
});
