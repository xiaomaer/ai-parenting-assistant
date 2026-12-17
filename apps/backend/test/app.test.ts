import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { test } from 'node:test';
import { isHealthResponse } from '@parenting/contracts';
import { buildApp, serverLogger } from '../src/app.js';
import { readServerConfig } from '../src/config.js';
import { loadFrontend } from '../src/frontend.js';

test('没有外部配置也能返回最小公开健康响应', async (t) => {
  const app = buildApp();
  t.after(() => app.close());
  const response = await app.inject('/api/health/live');
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['content-type'] ?? '', /application\/json/);
  assert.deepEqual(response.json(), { status: 'ok' });
  assert.equal(isHealthResponse(response.json()), true);
});

test('存活响应校验拒绝就绪状态、额外字段及空值', () => {
  for (const body of [
    { status: 'ready' },
    { status: 'ok', privateValue: 'fixture' },
    null,
  ])
    assert.equal(isHealthResponse(body), false);
});

test('HTTP 访问日志省略查询参数和认证信息，路由仍可读取查询参数', async (t) => {
  const logs: string[] = [];
  const app = buildApp({
    logger: {
      ...serverLogger,
      stream: new Writable({
        write(chunk, _encoding, callback) {
          logs.push(String(chunk));
          callback();
        },
      }),
    },
  });
  t.after(() => app.close());
  app.get<{ Querystring: { probe: string } }>(
    '/api/test-log',
    async (request, reply) => {
      reply.header('set-cookie', 'probe=private-response-cookie');
      return { received: request.query.probe === 'private-query-value' };
    },
  );
  const headers = {
    authorization: 'Bearer private-authorization',
    cookie: 'probe=private-request-cookie',
  };
  const found = await app.inject({
    url: '/api/test-log?probe=private-query-value',
    headers,
  });
  const missing = await app.inject({
    url: '/api/missing?probe=private-missing-value',
    headers,
  });
  assert.equal(found.statusCode, 200);
  assert.deepEqual(found.json(), { received: true });
  assert.equal(missing.statusCode, 404);
  assert.doesNotMatch(logs.join(''), /private-|\?probe=/);
  const requests = logs
    .map((line) => JSON.parse(line).req)
    .filter(Boolean)
    .map(({ method, url }) => ({ method, url }));
  assert.deepEqual(requests, [
    { method: 'GET', url: '/api/test-log' },
    { method: 'GET', url: '/api/missing' },
  ]);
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

test('同源入口支持页面刷新和缓存，API 与缺失资源仍返回 JSON 404', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'parenting-frontend-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const assets = join(directory, 'assets');
  await mkdir(assets);
  await writeFile(join(directory, 'index.html'), '<main>虚构前端</main>');
  await writeFile(join(assets, 'index-abcdefgh.js'), 'export {};');
  const app = buildApp({}, undefined, {
    frontend: await loadFrontend(directory),
  });
  t.after(() => app.close());
  const page = await app.inject('/conversations/sample?mode=fixture');
  assert.equal(page.statusCode, 200);
  assert.match(page.headers['content-type'] ?? '', /^text\/html/);
  assert.equal(page.headers['cache-control'], 'no-cache');
  const script = await app.inject('/assets/index-abcdefgh.js');
  assert.equal(script.statusCode, 200);
  assert.match(script.headers['content-type'] ?? '', /^text\/javascript/);
  assert.match(script.headers['cache-control'] ?? '', /immutable/);
  assert.equal(script.body, 'export {};');
  for (const path of [
    '/api',
    '/api/missing',
    '/assets',
    '/assets/missing.js',
    '/favicon.ico',
    '/.env',
  ]) {
    const missing = await app.inject(path);
    assert.equal(missing.statusCode, 404, path);
    assert.equal(missing.json().code, 'NOT_FOUND');
  }
  const write = await app.inject({
    method: 'POST',
    url: '/conversations/sample',
  });
  assert.equal(write.statusCode, 404);
});

test('就绪检查独立报告可用状态，存活检查保持成功', async (t) => {
  let available = true;
  const app = buildApp({}, undefined, { ready: async () => available });
  t.after(() => app.close());
  assert.deepEqual((await app.inject('/api/health/ready')).json(), {
    status: 'ready',
  });
  available = false;
  const failed = await app.inject('/api/health/ready');
  assert.equal(failed.statusCode, 503);
  assert.deepEqual(failed.json(), { status: 'unavailable' });
  assert.equal((await app.inject('/api/health/live')).statusCode, 200);
});
