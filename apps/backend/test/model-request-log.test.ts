import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchUpstream } from '../src/models/upstream.js';
import { createModels } from '../src/models/models.js';
import { readModelConfig } from '../src/models/config.js';

const metadata = {
  protocol: 'openai' as const,
  model: 'example/chat-model',
  project: 'chat-project',
  purpose: 'chat' as const,
};

test('请求日志只显示实际使用配置的允许字段，不泄漏 Key、URL、正文或无效运行编号', async (t) => {
  const logs: object[] = [];
  t.mock.method(console, 'info', (line: string) => logs.push(JSON.parse(line)));
  let guarded = false;
  let calls = 0;
  const config = {
    ...metadata,
    apiKey: 'secret-key',
    baseURL: 'https://private.example.invalid/v1',
  };
  await fetchUpstream(
    async () => {
      assert.equal(guarded, true);
      assert.equal(logs.length, 1);
      calls++;
      return Response.json({ answer: 'private-response' });
    },
    config.baseURL,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: 'private-request',
    },
    {
      stage: 'generation',
      model: config,
      runId: 'private-invalid-run',
      beforeAttempt: async () => {
        guarded = true;
      },
    },
  );
  assert.equal(calls, 1);
  assert.deepEqual(logs, [
    {
      event: 'model.request',
      stage: 'generation',
      purpose: 'chat',
      protocol: 'openai',
      model: 'example/chat-model',
      project: 'chat-project',
      attempt: 1,
    },
  ]);
  assert.doesNotMatch(
    JSON.stringify(logs),
    /secret-key|https:|private|Authorization|apiKey|baseURL/,
  );
});

test('权限 / 额度拒绝和取消没有请求日志，替身及非模型传输也不冒充模型调用', async (t) => {
  const logs: object[] = [];
  t.mock.method(console, 'info', (line: string) => logs.push(JSON.parse(line)));
  let calls = 0;

  const transport: typeof fetch = async () => {
    calls++;
    return new Response('ok');
  };

  await assert.rejects(
    fetchUpstream(
      transport,
      'https://example.invalid',
      {},
      {
        stage: 'generation',
        model: metadata,
        beforeAttempt: async () => {
          throw new Error('quota rejected');
        },
      },
    ),
    /quota rejected/,
  );
  await assert.rejects(
    fetchUpstream(
      transport,
      'https://example.invalid',
      { signal: AbortSignal.abort(new Error('cancelled')) },
      { stage: 'generation', model: metadata },
    ),
    /cancelled/,
  );
  assert.equal(calls, 0);
  assert.equal(logs.length, 0);
  await fetchUpstream(
    transport,
    'https://example.invalid',
    {},
    { stage: 'generation' },
  );
  assert.equal(logs.length, 0);
  const fixture = createModels(
    readModelConfig({ MODEL_MODE: 'fixture' }),
    transport,
  );
  for await (const _ of fixture.generate(
    'play',
    AbortSignal.timeout(5000),
    async () => {},
  )) {
  }
  assert.equal(calls, 1);
  assert.equal(logs.length, 0);
});

test('每次真实重试各有一条配置日志，attempt 和运行编号与请求对应', async (t) => {
  const logs: { event: string; attempt: number; runId: string }[] = [];
  t.mock.method(console, 'info', (line: string) => logs.push(JSON.parse(line)));
  t.mock.method(console, 'warn', () => {});
  let calls = 0;
  const runId = '00000000-0000-4000-8000-000000000000';
  await fetchUpstream(
    async () => new Response('', { status: ++calls === 1 ? 503 : 200 }),
    'https://example.invalid',
    { signal: AbortSignal.timeout(5000) },
    { stage: 'generation', model: metadata, runId },
  );
  assert.equal(calls, 2);
  assert.deepEqual(
    logs.map(({ event, attempt }) => [event, attempt]),
    [
      ['model.request', 1],
      ['model.request', 2],
      ['upstream.retry_response', 2],
    ],
  );
  assert.ok(logs.every((line) => line.runId === runId));
});
