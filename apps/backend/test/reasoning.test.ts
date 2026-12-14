import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readModelConfig } from '../src/models/config.js';
import { createModels, type ChatModelInput } from '../src/models/models.js';
import { createGooglePlanner } from '../src/models/google-model.js';
import { chatEnv } from './helpers/provider-config.js';
import { googleTextResponse, googleToolResponse } from './helpers/weather.js';

const input: ChatModelInput = {
  ageMonths: 30,
  messages: [{ role: 'user', content: '可以一起玩什么？' }],
};

const signal = () => AbortSignal.timeout(5000);

const recordUsage = async () => {};

const summaryRequest = {
  system: '只选原文编号',
  prompt: JSON.stringify({ sources: [{ source: 'u0', text: '喜欢阅读' }] }),
};
const summaryValue = { items: [{ source: 'u0', kind: 'preference' }] };
const runId = '00000000-0000-4000-8000-000000000000';

function openaiReply(
  content: string | null,
  extra: object = {},
  finish_reason = 'stop',
) {
  return Response.json({
    id: 'reasoning-test',
    object: 'chat.completion',
    created: 1,
    model: chatEnv.CHAT_MODEL_ID,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content, ...extra },
        finish_reason,
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
  });
}

function openaiStream() {
  return new Response(
    `data: ${JSON.stringify({ id: 'reasoning-test', object: 'chat.completion.chunk', created: 1, model: chatEnv.CHAT_MODEL_ID, choices: [{ index: 0, delta: { role: 'assistant', content: '好。' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } })}\n\ndata: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

test('推理 env 默认、显式档位、协议限制和脱敏校验；关闭与替身不增加要求', () => {
  for (const value of [undefined, '', '  ', 'default'])
    assert.equal(
      readModelConfig({ ...chatEnv, CHAT_REASONING_EFFORT: value })
        .reasoningEffort,
      'default',
    );
  for (const effort of [
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ])
    assert.equal(
      readModelConfig({ ...chatEnv, CHAT_REASONING_EFFORT: effort })
        .reasoningEffort,
      effort,
    );
  assert.throws(
    () =>
      readModelConfig({
        ...chatEnv,
        CHAT_REASONING_EFFORT: 'secret-key-invalid',
      }),
    (error) =>
      error instanceof Error &&
      /CHAT_REASONING_EFFORT/.test(error.message) &&
      !/secret-key-invalid/.test(error.message),
  );
  for (const mode of ['disabled', 'fixture'])
    assert.equal(
      readModelConfig({ MODEL_MODE: mode, CHAT_REASONING_EFFORT: 'invalid' })
        .reasoningEffort,
      'default',
    );
  for (const change of [
    { CHAT_MODEL_ID: 'gemini-3.1-flash-lite', CHAT_REASONING_EFFORT: 'none' },
    { CHAT_MODEL_ID: 'gemini-3.1-flash-lite', CHAT_REASONING_EFFORT: 'max' },
    {
      CHAT_MODEL_ID: 'gemini-3.1-flash-lite-preview',
      CHAT_REASONING_EFFORT: 'xhigh',
    },
    { CHAT_MODEL_ID: 'gemini-2.5-pro', CHAT_REASONING_EFFORT: 'none' },
    { CHAT_MODEL_ID: 'gemini-2.5-unknown', CHAT_REASONING_EFFORT: 'high' },
  ])
    assert.throws(() =>
      readModelConfig({ ...chatEnv, CHAT_PROTOCOL: 'google', ...change }),
    );
});

test('OpenAI 场景 1–4 共用 high：实际请求、输出上限和日志档位一致', async (t) => {
  const logs: { purpose: string; reasoningEffort: string }[] = [];
  t.mock.method(console, 'info', (line: string) => logs.push(JSON.parse(line)));
  let requests = 0;

  const transport: typeof fetch = async (_url, init) => {
    requests++;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.reasoning_effort, 'high');
    assert.equal(body.max_tokens, body.tools ? 1024 : 2048);
    if (body.stream) return openaiStream();
    if (body.tools)
      return openaiReply(
        null,
        {
          tool_calls: [
            {
              id: 'city-call',
              type: 'function',
              function: {
                name: 'search_cities',
                arguments: JSON.stringify({ name: '杭州' }),
              },
            },
          ],
        },
        'tool_calls',
      );
    return openaiReply(JSON.stringify(summaryValue));
  };

  const config = readModelConfig({
    ...chatEnv,
    CHAT_REASONING_EFFORT: 'high',
    CONTEXT_SUMMARY_ENABLED: 'true',
  });
  const model = createModels(config, transport);
  for (const value of [
    input,
    { ...input, knowledgeStatus: 'empty' as const, knowledge: [] },
    { ...input, weatherContext: '本轮天气工具结果' },
  ])
    for await (const _ of model.generate(value, signal(), recordUsage)) {
    }
  await createGooglePlanner(config, transport)(
    input,
    [],
    signal(),
    recordUsage,
    { beforeRetry: async () => {}, guard: async () => {} },
  );
  await model.summarize!(summaryRequest, signal(), recordUsage, runId);
  assert.equal(requests, 5);
  assert.deepEqual(
    logs.map((line) => line.purpose),
    [
      'chat',
      'knowledge-answer',
      'weather-answer',
      'weather-planning',
      'summary',
    ],
  );
  assert.ok(logs.every((line) => line.reasoningEffort === 'high'));
});

test('Google 级别模型的生成、工具规划与摘要均显式传 thinkingLevel', async (t) => {
  const logs: { reasoningEffort: string }[] = [];
  t.mock.method(console, 'info', (line: string) => logs.push(JSON.parse(line)));
  const configs: {
    thinkingLevel?: string;
    thinkingBudget?: number;
    includeThoughts?: boolean;
  }[] = [];

  const transport: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    const thinking = body.generationConfig.thinkingConfig;
    configs.push(thinking);
    assert.equal(thinking.thinkingLevel, 'high');
    assert.equal(thinking.thinkingBudget, undefined);
    if (String(url).includes(':streamGenerateContent'))
      return googleTextResponse();
    if (body.tools)
      return googleToolResponse('search_cities', { name: '杭州' });
    return Response.json({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text: JSON.stringify(summaryValue) }],
          },
          finishReason: 'STOP',
          index: 0,
        },
      ],
      usageMetadata: {
        promptTokenCount: 10,
        candidatesTokenCount: 2,
        totalTokenCount: 12,
      },
    });
  };

  const config = readModelConfig({
    ...chatEnv,
    CHAT_PROTOCOL: 'google',
    CHAT_MODEL_ID: 'gemini-3.1-flash-lite',
    CHAT_REASONING_EFFORT: 'high',
    CONTEXT_SUMMARY_ENABLED: 'true',
  });
  const model = createModels(config, transport);
  for await (const _ of model.generate(input, signal(), recordUsage)) {
  }
  await createGooglePlanner(config, transport)(
    input,
    [],
    signal(),
    recordUsage,
    { beforeRetry: async () => {}, guard: async () => {} },
  );
  await model.summarize!(summaryRequest, signal(), recordUsage, runId);
  assert.equal(configs.length, 3);
  assert.equal(configs[0]!.includeThoughts, true);
  assert.equal(configs[1]!.includeThoughts, undefined);
  assert.equal(configs[2]!.includeThoughts, undefined);
  assert.ok(logs.every((line) => line.reasoningEffort === 'high'));
});

test('Google 预算模型通过 SDK 映射 thinkingBudget，低高档有序且 none 显式传零', async () => {
  const budgets: number[] = [];
  for (const effort of ['none', 'low', 'high']) {
    const config = readModelConfig({
      ...chatEnv,
      CHAT_PROTOCOL: 'google',
      CHAT_MODEL_ID: 'gemini-2.5-flash',
      CHAT_REASONING_EFFORT: effort,
    });
    const model = createModels(config, async (_url, init) => {
      const thinking = JSON.parse(String(init?.body)).generationConfig
        .thinkingConfig;
      assert.equal(thinking.thinkingLevel, undefined);
      assert.equal(thinking.includeThoughts, true);
      assert.equal(typeof thinking.thinkingBudget, 'number');
      assert.ok(Number.isFinite(thinking.thinkingBudget));
      budgets.push(thinking.thinkingBudget);
      return googleTextResponse();
    });
    for await (const _ of model.generate(input, signal(), recordUsage)) {
    }
  }
  assert.equal(budgets[0], 0);
  assert.ok(budgets[1]! > 0 && budgets[1]! < budgets[2]!);
  assert.ok(budgets[2]! <= 24576);
});

test('default 不向任一协议发送强度字段，日志不伪造供应商默认档位', async (t) => {
  const logs: { reasoningEffort: string }[] = [];
  t.mock.method(console, 'info', (line: string) => logs.push(JSON.parse(line)));
  for (const protocol of ['openai', 'google'] as const) {
    const config = readModelConfig({
      ...chatEnv,
      CHAT_PROTOCOL: protocol,
      CHAT_MODEL_ID:
        protocol === 'google' ? 'gemini-3.1-flash-lite' : chatEnv.CHAT_MODEL_ID,
    });
    const model = createModels(config, async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.reasoning_effort, undefined);
      assert.equal(
        body.generationConfig?.thinkingConfig?.thinkingLevel,
        undefined,
      );
      assert.equal(
        body.generationConfig?.thinkingConfig?.thinkingBudget,
        undefined,
      );
      return protocol === 'google' ? googleTextResponse() : openaiStream();
    });
    for await (const _ of model.generate(input, signal(), recordUsage)) {
    }
  }
  assert.deepEqual(
    logs.map((line) => line.reasoningEffort),
    ['default', 'default'],
  );
});
