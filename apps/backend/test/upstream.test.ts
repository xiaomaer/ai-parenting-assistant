import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  classifyUpstream,
  fetchUpstream,
  upstreamReason,
  UpstreamError,
} from '../src/models/upstream.js';
import { createModels } from '../src/models/models.js';
import { readModelConfig } from '../src/models/config.js';
import {
  isStreamEvent,
  runReasonMessages,
  type RunReason,
} from '@parenting/contracts';

const input = {
  ageMonths: 30,
  messages: [{ role: 'user' as const, content: '虚构测试问题' }],
};
const config = readModelConfig({
  MODEL_MODE: 'google',
  GOOGLE_GENERATIVE_AI_API_KEY: 'synthetic-private-key',
  GOOGLE_MODEL_ID: 'gemini-3.1-flash-lite',
  MODEL_PROJECT_ALIAS: 'synthetic',
  MODEL_RPM: '10',
  MODEL_TPM: '250000',
  MODEL_RPD: '100',
});

function stream(text = '成功。') {
  return new Response(
    `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text }] }, index: 0, finishReason: 'STOP' }] })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

test('503退避后恢复，逐次预留且只记录允许字段', async (t) => {
  const logs: string[] = [];
  t.mock.method(console, 'warn', (value: string) => logs.push(value));
  t.mock.method(console, 'info', (value: string) => logs.push(value));
  const reserved: number[] = [];
  const times: number[] = [];
  const runId = randomUUID();
  const result = await fetchUpstream(
    async () => {
      times.push(Date.now());
      return times.length === 1
        ? new Response('secret body', {
            status: 503,
            headers: { 'content-type': 'text/html; private=secret' },
          })
        : new Response('ok');
    },
    'https://example.invalid/private-key',
    { body: 'private question' },
    {
      stage: 'generation',
      runId,
      beforeAttempt: async (attempt) => {
        reserved.push(attempt);
      },
    },
  );
  assert.equal(await result.text(), 'ok');
  assert.deepEqual(reserved, [1, 2]);
  assert.ok(times[1]! - times[0]! >= 1000);
  assert.equal(logs.length, 2);
  const { elapsedMs, retryDelayMs, ...failure } = JSON.parse(logs[0]!);
  assert.ok(Number.isInteger(elapsedMs) && elapsedMs >= 0);
  assert.ok(retryDelayMs >= 1000 && retryDelayMs <= 1250);
  assert.deepEqual(failure, {
    responseKind: 'html',
    event: 'upstream.failure',
    stage: 'generation',
    category: 'busy',
    attempt: 1,
    retry: true,
    statusCode: 503,
    runId,
  });
  const { elapsedMs: retryMs, ...retry } = JSON.parse(logs[1]!);
  assert.ok(Number.isInteger(retryMs) && retryMs >= 0);
  assert.deepEqual(retry, {
    event: 'upstream.retry_response',
    stage: 'generation',
    attempt: 2,
    statusCode: 200,
    runId,
  });
  assert.doesNotMatch(logs.join(''), /secret|private|https/);
});

test('持续502或503最多三次，429及配置错误不重试，过长Retry-After不提前重试', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const status of [502, 503, 429, 400, 401, 403, 404]) {
    let calls = 0;
    await assert.rejects(
      fetchUpstream(
        async () => {
          calls++;
          return new Response('secret', { status });
        },
        'https://example.invalid',
        {},
        { stage: 'embedding' },
      ),
      (error) => error instanceof UpstreamError && error.statusCode === status,
    );
    assert.equal(calls, status >= 500 ? 3 : 1);
  }
  let calls = 0;
  await assert.rejects(
    fetchUpstream(
      async () => {
        calls++;
        return new Response(null, {
          status: 503,
          headers: { 'retry-after': '60' },
        });
      },
      'https://example.invalid',
      {},
      { stage: 'generation' },
    ),
  );
  assert.equal(calls, 1);
});

test('明确网络错误可恢复，退避期间取消和截止不再预留或出站', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let calls = 0;
  await fetchUpstream(
    async () => {
      if (++calls === 1)
        throw new TypeError('private', { cause: { code: 'ECONNRESET' } });
      return new Response('ok');
    },
    'https://example.invalid',
    {},
    { stage: 'countTokens' },
  );
  assert.equal(calls, 2);
  for (const timed of [false, true]) {
    calls = 0;
    const controller = new AbortController();
    const signal = timed ? AbortSignal.timeout(50) : controller.signal;
    const pending = fetchUpstream(
      async () => {
        calls++;
        if (!timed) setTimeout(() => controller.abort(), 50);
        return new Response(null, { status: 503 });
      },
      'https://example.invalid',
      { signal },
      { stage: 'generation' },
    );
    await assert.rejects(pending, {
      name: timed ? 'TimeoutError' : 'AbortError',
    });
    assert.equal(calls, 1);
  }
});

test('追加预留失败时零额外请求；成功响应的流错误不重放', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let calls = 0;
  const quota = new Error('quota');
  await assert.rejects(
    fetchUpstream(
      async () => {
        calls++;
        return new Response(null, { status: 503 });
      },
      'https://example.invalid',
      {},
      {
        stage: 'generation',
        beforeAttempt: async (attempt) => {
          if (attempt > 1) throw quota;
        },
      },
    ),
    (error) => error === quota,
  );
  assert.equal(calls, 1);
  calls = 0;
  const response = await fetchUpstream(
    async () => {
      calls++;
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error('stream interrupted'));
          },
        }),
      );
    },
    'https://example.invalid',
    {},
    { stage: 'generation' },
  );
  await assert.rejects(response.text());
  assert.equal(calls, 1);
});

for (const status of [502, 503])
  test(`实际Google SDK在同一生成内${status}恢复，输出唯一正文且只追加一次预留`, async (t) => {
    t.mock.method(console, 'warn', () => {});
    let calls = 0,
      reservations = 0;
    const model = createModels(config, async () =>
      ++calls === 1 ? new Response(null, { status }) : stream(),
    );
    const parts = [];
    for await (const part of model.generate(
      input,
      AbortSignal.timeout(6000),
      async () => {},
      {
        beforeRetry: async () => {
          reservations++;
        },
      },
    ))
      parts.push(part);
    assert.equal(calls, 2);
    assert.equal(reservations, 1);
    assert.equal(
      parts.map((part) => ('delta' in part ? part.delta : '')).join(''),
      '成功。',
    );
  });

test('生成响应开始后中断不重试，取消阻止迟到请求', async (t) => {
  const logs: string[] = [];
  t.mock.method(console, 'warn', (line: string) => logs.push(line));
  let calls = 0,
    reservations = 0;
  const model = createModels(config, async () => {
    calls++;
    return new Response(
      new ReadableStream({
        async start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '暂时正文' }] }, index: 0 }] })}\n\n`,
            ),
          );
          await delay(50);
          controller.error(
            new TypeError('private', { cause: { code: 'ECONNRESET' } }),
          );
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  });
  let text = '';
  await assert.rejects(async () => {
    for await (const part of model.generate(
      input,
      AbortSignal.timeout(5000),
      async () => {},
      {
        beforeRetry: async () => {
          reservations++;
        },
      },
    ))
      if ('delta' in part) text += part.delta;
  });
  const failure = logs
    .map((line) => JSON.parse(line))
    .find((e) => e.event === 'upstream.failure');
  assert.equal(failure.statusCode, 200);
  assert.equal(failure.attempt, 1);
  assert.equal(failure.retry, false);
  assert.equal(failure.networkCode, 'ECONNRESET');
  assert.doesNotMatch(logs.join(''), /private|暂时正文/u);
  assert.ok(text.length);
  assert.equal(calls, 1);
  assert.equal(reservations, 0);
});

test('新原因通过业务事件校验且旧原因仍有效，知识与生成错误分开', () => {
  const samples: [UpstreamError, RunReason][] = [
    [new UpstreamError('generation', 'busy', 503), 'UPSTREAM_BUSY'],
    [new UpstreamError('generation', 'network'), 'UPSTREAM_NETWORK'],
    [
      new UpstreamError('generation', 'configuration', 403),
      'UPSTREAM_CONFIGURATION',
    ],
    [new UpstreamError('generation', 'response'), 'UPSTREAM_RESPONSE_ERROR'],
    [new UpstreamError('embedding', 'busy', 503), 'KNOWLEDGE_SERVICE_ERROR'],
    [new UpstreamError('rerank', 'limited', 429), 'UPSTREAM_LIMITED'],
  ];
  for (const [error, reason] of samples) {
    assert.equal(upstreamReason(error), reason);
    assert.ok(runReasonMessages[reason]);
    assert.ok(
      isStreamEvent({
        protocolVersion: 1,
        runId: randomUUID(),
        seq: 1,
        conversationVersion: 1,
        contextVersion: '1:0',
        type: 'run.ended',
        status: 'failed',
        reason,
        recovery: 'new_operation',
      }),
    );
  }
  assert.ok(runReasonMessages.UPSTREAM_ERROR);
  assert.equal(
    classifyUpstream(new Error('private'), 'generation').category,
    'response',
  );
});

test('遵守有效Retry-After，证书等非暂时网络错误分类但不重试', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const times: number[] = [];
  await fetchUpstream(
    async () => {
      times.push(Date.now());
      return times.length === 1
        ? new Response(null, { status: 503, headers: { 'retry-after': '2' } })
        : new Response('ok');
    },
    'https://example.invalid',
    {},
    { stage: 'generation' },
  );
  assert.ok(times[1]! - times[0]! >= 2000);
  let calls = 0;
  await assert.rejects(
    fetchUpstream(
      async () => {
        calls++;
        throw new TypeError('private', { cause: { code: 'CERT_HAS_EXPIRED' } });
      },
      'https://example.invalid',
      {},
      { stage: 'generation' },
    ),
    (error) =>
      error instanceof UpstreamError &&
      error.category === 'network' &&
      error.networkCode === 'CERT_HAS_EXPIRED',
  );
  assert.equal(calls, 1);
});
