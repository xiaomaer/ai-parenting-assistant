import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isHealthResponse } from '@parenting/contracts';
import { buildApp } from '../src/app.js';
import { readServerConfig } from '../src/config.js';

test('没有外部配置也能返回最小公开健康响应', async (t) => {
  const app = buildApp();
  t.after(() => app.close());
  const response = await app.inject('/api/health/live');
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['content-type'] ?? '', /application\/json/);
  assert.deepEqual(response.json(), { status: 'ok' });
  assert.equal(isHealthResponse(response.json()), true);
});

for (const method of ['GET', 'POST'] as const) {
  test(`未知 ${method} API 返回 JSON 404`, async (t) => {
    const app = buildApp();
    t.after(() => app.close());
    const response = await app.inject({ method, url: '/api/missing' });
    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), {
      code: 'NOT_FOUND',
      message: '接口不存在',
    });
    assert.doesNotMatch(response.body, /<html|stack/i);
  });
}

test('内部异常不泄露原始错误', async (t) => {
  const app = buildApp();
  t.after(() => app.close());
  app.get('/api/test-error', () => {
    throw new Error('fixture-private-detail');
  });
  const response = await app.inject('/api/test-error');
  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.json(), {
    code: 'INTERNAL_ERROR',
    message: '服务暂时不可用',
  });
  assert.doesNotMatch(response.body, /fixture-private-detail|stack/);
});

test('无效 JSON 保留客户端错误状态且不回显输入', async (t) => {
  const app = buildApp();
  t.after(() => app.close());
  app.post('/api/test-json', async () => ({ status: 'ok' }));
  const response = await app.inject({
    method: 'POST',
    url: '/api/test-json',
    headers: { 'content-type': 'application/json' },
    payload: '{invalid-fixture',
  });
  assert.equal(response.statusCode, 400);
  assert.deepEqual(response.json(), {
    code: 'BAD_REQUEST',
    message: '请求格式不正确',
  });
});

test('启动配置默认回环监听，拒绝无效端口', () => {
  assert.deepEqual(readServerConfig({}), { host: '127.0.0.1', port: 3000 });
  for (const port of ['0', '65536', 'NaN', '', '1.5']) {
    assert.throws(
      () => readServerConfig({ BACKEND_PORT: port }),
      /BACKEND_PORT/,
    );
  }
});
