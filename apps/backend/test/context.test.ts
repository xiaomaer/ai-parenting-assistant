import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import Fastify from 'fastify';
import {
  isStreamEvent,
  runCreateSchema,
  streamEventSchema,
  type StreamEvent,
} from '@parenting/contracts';
import { readModelConfig } from '../src/models/config.js';
import { createModels, type ModelUsage } from '../src/models/models.js';
import { createSummaryModel } from '../src/context/model.js';
import {
  SummaryError,
  buildSummaryRequest,
  recentMessages,
  rebuildSummary,
} from '../src/context/summary.js';
import { UpstreamError, upstreamReason } from '../src/models/upstream.js';
import { googleTextResponse } from './helpers/weather.js';

const sources = [
  {
    id: randomUUID(),
    text: '只有十分钟，没有额外材料；我不确定他是不是不喜欢这个游戏。',
  },
];
const config = {
  ...readModelConfig({
    MODEL_MODE: 'fixture',
    CONTEXT_SUMMARY_ENABLED: 'true',
  }),
  mode: 'google' as const,
  apiKey: 'fictional',
  model: 'gemini-3.1-flash-lite',
};

test('会话摘要进度与失败使用共享严格协议，客户端不可注入摘要', async (t) => {
  const app = Fastify({
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
  });
  t.after(() => app.close());
  app.post('/event', { schema: { body: streamEventSchema } }, async () => ({}));
  app.post('/run', { schema: { body: runCreateSchema } }, async () => ({}));
  const common = {
    protocolVersion: 1 as const,
    runId: randomUUID(),
    seq: 1,
    conversationVersion: 1,
    contextVersion: '1:0',
  };
  const events: StreamEvent[] = [
    { ...common, type: 'run.progress', phase: 'summarizing' },
    {
      ...common,
      type: 'run.ended',
      status: 'failed',
      reason: 'CONTEXT_SUMMARY_UNAVAILABLE',
      recovery: 'new_operation',
    },
    {
      ...common,
      type: 'run.ended',
      status: 'rejected',
      reason: 'CONTEXT_NEEDS_INPUT',
      recovery: 'new_operation',
    },
  ];
  for (const payload of events) {
    assert.equal(isStreamEvent(payload), true);
    assert.equal(
      (await app.inject({ method: 'POST', url: '/event', payload })).statusCode,
      200,
    );
    for (const invalid of [
      { ...payload, summary: sources },
      { ...payload, protocolVersion: 4 },
    ]) {
      assert.equal(isStreamEvent(invalid), false);
      assert.equal(
        (await app.inject({ method: 'POST', url: '/event', payload: invalid }))
          .statusCode,
        400,
      );
    }
  }
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/event',
        payload: { ...events[0], phase: 'invented' },
      })
    ).statusCode,
    400,
  );
  const payload = {
    operationId: randomUUID(),
    expectedVersion: 1,
    message: '室内轮流游戏',
  };
  assert.equal(
    (await app.inject({ method: 'POST', url: '/run', payload })).statusCode,
    200,
  );
  for (const field of ['summary', 'history', 'contextSummary'])
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/run',
          payload: { ...payload, [field]: sources },
        })
      ).statusCode,
      400,
    );
});

test('摘要默认关闭、配置严格，替身同契约且不访问真实服务', async () => {
  assert.equal(readModelConfig({}).contextSummaryEnabled, false);
  assert.equal(
    createModels(readModelConfig({ MODEL_MODE: 'fixture' })).summarize,
    undefined,
  );
  for (const value of ['yes', '1', '', 'TRUE'])
    assert.throws(() => readModelConfig({ CONTEXT_SUMMARY_ENABLED: value }));
  const adapter = createModels(
    readModelConfig({ MODEL_MODE: 'fixture', CONTEXT_SUMMARY_ENABLED: 'true' }),
    async () => {
      throw new Error('禁止出站');
    },
  );
  let usage: ModelUsage | undefined;
  const selected = await adapter.summarize!(
    buildSummaryRequest(sources, '然后呢？'),
    AbortSignal.timeout(1000),
    async (value) => {
      usage = value;
    },
    randomUUID(),
  );
  assert.deepEqual(rebuildSummary(selected, sources), [
    { sourceRunId: sources[0]!.id, kind: 'constraint', text: sources[0]!.text },
  ]);
  assert.deepEqual(usage, { inputTokens: 0, outputTokens: 0 });
});

test('摘录重建保留整条否定及不确定原文，伪造、重复、空和自由正文均拒绝', () => {
  const selection = { items: [{ source: 'u0', kind: 'uncertainty' }] };
  assert.equal(rebuildSummary(selection, sources)[0]!.text, sources[0]!.text);
  const request = buildSummaryRequest(sources, '换个话题，怎么选绘本？');
  assert.ok(!JSON.stringify(request).includes(sources[0]!.id));
  assert.deepEqual(JSON.parse(request.prompt).sources, [
    { source: 'u0', text: sources[0]!.text },
  ]);
  for (const value of [
    { items: [] },
    { ...selection, text: '改写' },
    { items: [...selection.items, ...selection.items] },
    { items: [{ source: 'u1', kind: 'constraint' }] },
    { items: [{ source: 'u00', kind: 'constraint' }] },
    { items: [{ source: 'u0', kind: 'fact' }] },
    { items: [{ source: 'u0', kind: 'constraint', text: '自由正文' }] },
    {
      items: Array.from({ length: 9 }, (_, i) => ({
        source: `u${i}`,
        kind: 'constraint',
      })),
    },
  ])
    assert.throws(() => rebuildSummary(value, sources), SummaryError);
  const large = Array.from({ length: 2 }, () => ({
    id: randomUUID(),
    text: '中'.repeat(1000),
  }));
  assert.throws(
    () =>
      rebuildSummary(
        {
          items: [
            { source: 'u0', kind: 'constraint' },
            { source: 'u1', kind: 'constraint' },
          ],
        },
        large,
      ),
    SummaryError,
  );
  const eight = Array.from({ length: 8 }, () => ({
    id: randomUUID(),
    text: '原文',
  }));
  assert.equal(
    rebuildSummary(
      { items: eight.map((_, i) => ({ source: `u${i}`, kind: 'constraint' })) },
      eight,
    ).length,
    8,
  );
  const exact = [
    { id: randomUUID(), text: '' },
    { id: randomUUID(), text: '中'.repeat(1000) },
  ];
  const initialBytes = Buffer.byteLength(
    JSON.stringify(
      exact.map((source) => ({
        sourceRunId: source.id,
        kind: 'constraint',
        text: source.text,
      })),
    ),
  );
  exact[0]!.text = 'a'.repeat(4000 - initialBytes);
  const exactSelection = {
    items: exact.map((_, i) => ({ source: `u${i}`, kind: 'constraint' })),
  };
  assert.equal(
    Buffer.byteLength(JSON.stringify(rebuildSummary(exactSelection, exact))),
    4000,
  );
  exact[0]!.text += 'a';
  assert.throws(() => rebuildSummary(exactSelection, exact), SummaryError);
});

test('完整消息对按 UTF-8 预算保留，摘要输入超量不截断', () => {
  const row = { id: randomUUID(), inputText: '用户原文', text: '回答正文' };
  const base = Buffer.byteLength(
    JSON.stringify([
      { role: 'user', content: row.inputText },
      { role: 'assistant', content: '' },
    ]),
  );
  assert.equal(
    recentMessages([{ ...row, text: 'a'.repeat(8000 - base) }]).messages.length,
    2,
  );
  assert.equal(
    recentMessages([{ ...row, text: 'a'.repeat(8001 - base) }]).messages.length,
    0,
  );
  assert.equal(
    recentMessages([{ ...row, text: '中'.repeat(3000) }]).ids.length,
    0,
  );
  const request = buildSummaryRequest(sources, 'a');
  const spare = 16000 - Buffer.byteLength(JSON.stringify(request));
  assert.equal(
    Buffer.byteLength(
      JSON.stringify(buildSummaryRequest(sources, 'a'.repeat(spare + 1))),
    ),
    16000,
  );
  assert.throws(
    () => buildSummaryRequest(sources, 'a'.repeat(spare + 2)),
    (error) =>
      error instanceof SummaryError && error.reason === 'CONTEXT_NEEDS_INPUT',
  );
});

test('Google 摘要选择走真实SDK JSON契约，503 / 429 / 非法结构均无重试', async () => {
  for (const behavior of ['normal', '503', '429', 'invalid']) {
    let calls = 0;
    const usages: ModelUsage[] = [];
    const adapter = createSummaryModel(config, async (_url, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      assert.equal(body.tools, undefined);
      assert.ok(!JSON.stringify(body).includes(sources[0]!.id));
      if (/^\d+$/.test(behavior))
        return new Response(null, { status: Number(behavior) });
      return Response.json({
        candidates: [
          {
            index: 0,
            content: {
              role: 'model',
              parts: [
                {
                  text: JSON.stringify(
                    behavior === 'invalid'
                      ? { items: [] }
                      : { items: [{ source: 'u0', kind: 'constraint' }] },
                  ),
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: {
          promptTokenCount: 10,
          candidatesTokenCount: 5,
          totalTokenCount: 15,
        },
      });
    });

    const run = () =>
      adapter(
        buildSummaryRequest(sources, '继续这个游戏'),
        AbortSignal.timeout(2000),
        async (value) => {
          usages.push(value);
        },
        randomUUID(),
      );

    if (behavior === 'normal')
      assert.equal(rebuildSummary(await run(), sources).length, 1);
    else
      await assert.rejects(
        run,
        (error) =>
          error instanceof UpstreamError &&
          upstreamReason(error) ===
            (behavior === '429'
              ? 'UPSTREAM_LIMITED'
              : 'CONTEXT_SUMMARY_UNAVAILABLE'),
      );
    assert.equal(calls, 1);
    assert.equal(usages.length, 1);
    if (behavior === 'normal')
      assert.deepEqual(usages[0], { inputTokens: 10, outputTokens: 5 });
    else assert.deepEqual(usages[0], { inputTokens: null, outputTokens: null });
  }
});

test('摘要真实出站前复核 guard，父信号取消后不发请求', async () => {
  let calls = 0;
  const adapter = createSummaryModel(config, async () => {
    calls++;
    throw new Error('不得出站');
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() =>
    adapter(
      buildSummaryRequest(sources, '继续'),
      controller.signal,
      async () => {},
      randomUUID(),
    ),
  );
  assert.equal(calls, 0);
  await assert.rejects(() =>
    adapter(
      buildSummaryRequest(sources, '继续'),
      AbortSignal.timeout(1000),
      async () => {},
      randomUUID(),
      async () => {
        throw new Error('已失效');
      },
    ),
  );
  assert.equal(calls, 0);
});

test('真实SDK回答载荷将摘录与当前纠正分开，固定年龄与当前问题优先', async () => {
  const current = '现在有半小时，也有积木。请按新条件安排。';
  const model = createModels(config, async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const system = body.systemInstruction.parts
      .map((part: { text: string }) => part.text)
      .join('');
    assert.match(system, /51 个月/);
    assert.match(system, /当前问题与纠正优先于历史条件/);
    assert.match(system, /固定月龄不被摘录覆盖/);
    const contents = JSON.stringify(body.contents);
    assert.ok(contents.includes(sources[0]!.text));
    assert.equal(body.contents.at(-1).parts.at(-1).text, current);
    assert.ok(!contents.includes(sources[0]!.id));
    assert.equal(body.tools, undefined);
    return googleTextResponse();
  });
  for await (const _ of model.generate(
    {
      ageMonths: 51,
      contextSummary: [{ kind: 'constraint', text: sources[0]!.text }],
      messages: [{ role: 'user', content: current }],
    },
    AbortSignal.timeout(5000),
    async () => {},
  )) {
  }
});
