import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextRequest, createOperation } from '../src/lib/context-api.js';

test('失败重试复用操作 ID，修改输入后生成新 ID', () => {
  const operation = createOperation();
  const id = operation({ displayName: '虚构孩子', months: 18 });
  assert.equal(operation({ displayName: '虚构孩子', months: 18 }), id);
  assert.notEqual(operation({ displayName: '虚构孩子', months: 19 }), id);
});

test('业务写请求携带同源 Cookie 与 CSRF，网络及业务失败不能当作保存成功', async (t) => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = (async (path, init) => {
    assert.equal(path, '/api/children');
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(init?.cache, 'no-store');
    assert.equal(
      (init?.headers as Record<string, string>)['X-CSRF-Protection'],
      '1',
    );
    return new Response(
      JSON.stringify({ code: 'CONFLICT', message: '资料已变化' }),
      { status: 409 },
    );
  }) as typeof fetch;
  await assert.rejects(
    () =>
      contextRequest('/children', { method: 'POST', body: { fixture: true } }),
    /资料已变化/,
  );
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(() => contextRequest('/children'), /暂时无法连接服务/);
});
