import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAuthConfig, readDatabaseUrl } from '../src/config.js';

test('认证配置要求密钥、精确来源与明确的注册开关', () => {
  const env = {
    BETTER_AUTH_SECRET: 'fictional-test-secret-longer-than-32-characters',
  };
  assert.equal(readAuthConfig(env).allowRegistration, true);
  assert.equal(
    readAuthConfig({ ...env, AUTH_ALLOW_REGISTRATION: 'false' })
      .allowRegistration,
    false,
  );
  assert.throws(() => readAuthConfig({}), /BETTER_AUTH_SECRET/);
  assert.throws(
    () => readAuthConfig({ ...env, AUTH_ALLOW_REGISTRATION: 'yes' }),
    /AUTH_ALLOW_REGISTRATION/,
  );
  for (const source of [
    'https://example.test/path',
    'https://user:password@example.test',
    'https://*.example.test',
    'invalid',
  ]) {
    assert.throws(() => readAuthConfig({ ...env, AUTH_BASE_URL: source }));
  }
  assert.throws(
    () => readAuthConfig({ ...env, NODE_ENV: 'production' }),
    /HTTPS/,
  );
  assert.equal(
    readAuthConfig({
      ...env,
      NODE_ENV: 'production',
      AUTH_BASE_URL: 'https://example.test',
      AUTH_TRUSTED_ORIGINS: 'https://example.test',
    }).allowRegistration,
    false,
  );
});

test('数据库配置拒绝无效连接且错误不泄露输入', () => {
  for (const value of [
    '',
    'https://example.test',
    'postgresql://user:fixture-secret@host',
  ]) {
    assert.throws(
      () => readDatabaseUrl({ DATABASE_URL: value }),
      (error) =>
        error instanceof Error && !error.message.includes('fixture-secret'),
    );
  }
});
