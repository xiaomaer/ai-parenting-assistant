import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchHealth } from '../src/lib/health';

test('请求同源路径并传递取消信号，验证成功响应', async (t) => {
  const controller = new AbortController();
  t.mock.method(
    globalThis,
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(input, '/api/health/live');
      assert.equal(init?.credentials, 'same-origin');
      assert.equal(init?.signal, controller.signal);
      return Response.json({ status: 'ok' });
    },
  );
  assert.deepEqual(await fetchHealth(controller.signal), { status: 'ok' });
});

for (const body of [
  { status: 'ready' },
  { status: 'ok', privateValue: 'fixture' },
  null,
]) {
  test(`无效响应不能被当成连接成功：${JSON.stringify(body)}`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () => Response.json(body));
    await assert.rejects(
      fetchHealth(new AbortController().signal),
      /不符合约定/,
    );
  });
}

test('HTTP错误和无效JSON均拒绝', async (t) => {
  const mock = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('unavailable', { status: 503 }),
  );
  await assert.rejects(fetchHealth(new AbortController().signal), /检测失败/);
  mock.mock.mockImplementation(async () => new Response('{invalid'));
  await assert.rejects(fetchHealth(new AbortController().signal), SyntaxError);
});

test('网络失败和取消不被转换成成功', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new DOMException('cancelled', 'AbortError');
  });
  await assert.rejects(fetchHealth(new AbortController().signal), {
    name: 'AbortError',
  });
});
