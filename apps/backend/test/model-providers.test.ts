import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createModels, type ModelUsage } from '../src/models/models.js';
import { createGooglePlanner } from '../src/models/google-model.js';
import { readModelConfig } from '../src/models/config.js';
import { readKnowledgeConfig } from '../src/knowledge/config.js';
import { createKnowledgeClients } from '../src/knowledge/clients.js';
import {
  createEmbeddingProfile,
  embeddingProfileKey,
  knowledgeEmbeddingProfile,
} from '../src/knowledge/embedding-profile.js';
import { filterKnowledgeSources } from '../src/knowledge/usage-policy.js';
import { approvedKnowledge } from './helpers/knowledge-database.js';
import { manifestHash } from '../src/knowledge/manifest.js';
import { chatEnv, knowledgeEnv } from './helpers/provider-config.js';

const signal = () => AbortSignal.timeout(5000);

const usage = { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 };

const completion = (
  content: string | null,
  extra: object = {},
  finishReason = 'stop',
) =>
  Response.json({
    id: 'chat-test',
    object: 'chat.completion',
    created: 1,
    model: chatEnv.CHAT_MODEL_ID,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content, ...extra },
        finish_reason: finishReason,
      },
    ],
    usage,
  });

const input = {
  ageMonths: 30,
  messages: [{ role: 'user' as const, content: '今天可以一起做什么活动？' }],
};

function textStream(text = '一起阅读。', finishReason = 'stop') {
  const chunk = (delta: object, finish_reason: string | null = null) => ({
    id: 'chat-test',
    object: 'chat.completion.chunk',
    created: 1,
    model: chatEnv.CHAT_MODEL_ID,
    choices: [{ index: 0, delta, finish_reason }],
  });

  return new Response(
    [
      chunk({ role: 'assistant', content: text }),
      { ...chunk({}, finishReason), usage },
    ]
      .map((part) => `data: ${JSON.stringify(part)}\n\n`)
      .join('') + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

test('OpenAI 普通和知识回答使用同一模型连接，真实 SSE 增量与用量进入适配器', async (t) => {
  const requestLogs: {
    purpose: string;
    protocol: string;
    model: string;
    project: string;
  }[] = [];
  t.mock.method(console, 'info', (line: string) =>
    requestLogs.push(JSON.parse(line)),
  );
  const requests: Record<string, unknown>[] = [];
  const model = createModels(readModelConfig(chatEnv), async (url, init) => {
    assert.equal(
      String(url),
      'https://chat.example.invalid/v1/chat/completions',
    );
    assert.equal(
      new Headers(init?.headers).get('authorization'),
      `Bearer ${chatEnv.CHAT_API_KEY}`,
    );
    assert.equal(init?.redirect, 'error');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, chatEnv.CHAT_MODEL_ID);
    assert.equal(body.stream, true);
    assert.equal(body.generationConfig, undefined);
    requests.push(body);
    return textStream();
  });
  const usages: ModelUsage[] = [];
  for (const request of [
    input,
    { ...input, knowledgeStatus: 'empty' as const, knowledge: [] },
  ]) {
    let text = '';
    for await (const part of model.generate(
      request,
      signal(),
      async (value) => {
        usages.push(value);
      },
    ))
      if ('delta' in part) text += part.delta;
    assert.equal(text, '一起阅读。');
  }
  assert.equal(requests.length, 2);
  assert.deepEqual(
    requestLogs.map((line) => line.purpose),
    ['chat', 'knowledge-answer'],
  );
  assert.ok(
    requestLogs.every(
      (line) =>
        line.protocol === 'openai' &&
        line.model === chatEnv.CHAT_MODEL_ID &&
        line.project === chatEnv.MODEL_PROJECT_ALIAS,
    ),
  );
  assert.deepEqual(usages, [
    { inputTokens: 10, outputTokens: 2 },
    { inputTokens: 10, outputTokens: 2 },
  ]);
});

test('同一 OpenAI 连接支持天气 Function Calling 和摘要 JSON schema，分别计用量', async (t) => {
  const requestLogs: { purpose: string }[] = [];
  t.mock.method(console, 'info', (line: string) =>
    requestLogs.push(JSON.parse(line)),
  );
  const bodies: Record<string, unknown>[] = [];

  const transport: typeof fetch = async (url, init) => {
    assert.equal(
      String(url),
      'https://chat.example.invalid/v1/chat/completions',
    );
    assert.equal(
      new Headers(init?.headers).get('authorization'),
      `Bearer ${chatEnv.CHAT_API_KEY}`,
    );
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    if (body.tools) {
      assert.ok(
        body.tools.some(
          (entry: { function: { name: string } }) =>
            entry.function.name === 'search_cities',
        ),
      );
      return completion(
        null,
        {
          tool_calls: [
            {
              id: 'call-city',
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
    }
    assert.equal(body.response_format.type, 'json_schema');
    return completion(
      JSON.stringify({ items: [{ source: 'u0', kind: 'preference' }] }),
    );
  };

  const config = readModelConfig({
    ...chatEnv,
    CONTEXT_SUMMARY_ENABLED: 'true',
  });
  const usages: ModelUsage[] = [];

  const record = async (value: ModelUsage) => {
    usages.push(value);
  };

  const calls = await createGooglePlanner(config, transport)(
    input,
    [],
    signal(),
    record,
    { beforeRetry: async () => {}, guard: async () => {} },
  );
  assert.deepEqual(calls, [
    { toolName: 'search_cities', input: { name: '杭州' } },
  ]);
  const summary = await createModels(config, transport).summarize!(
    {
      system: '只选择原文编号',
      prompt: JSON.stringify({ sources: [{ source: 'u0', text: '喜欢阅读' }] }),
    },
    signal(),
    record,
    '00000000-0000-4000-8000-000000000000',
  );
  assert.deepEqual(summary, { items: [{ source: 'u0', kind: 'preference' }] });
  assert.equal(bodies.length, 2);
  assert.deepEqual(
    requestLogs.map((line) => line.purpose),
    ['weather-planning', 'summary'],
  );
  assert.ok(bodies.every((body) => body.model === chatEnv.CHAT_MODEL_ID));
  assert.equal(usages.length, 2);
});

test('OpenAI 取消零出站，截断流不被当作完整成功', async () => {
  let requests = 0;
  const model = createModels(readModelConfig(chatEnv), async () => {
    requests++;
    return textStream('未完成', 'length');
  });

  const collect = async (abortSignal: AbortSignal) => {
    for await (const _ of model.generate(input, abortSignal, async () => {})) {
    }
  };

  await assert.rejects(
    collect(AbortSignal.abort(new Error('cancelled'))),
    /cancelled/,
  );
  assert.equal(requests, 0);
  await assert.rejects(collect(signal()));
  assert.equal(requests, 1);
});

test('Google 新配置使用指定基础 URL 和模型，不发送 OpenAI 认证', async () => {
  const model = createModels(
    readModelConfig({
      ...chatEnv,
      CHAT_PROTOCOL: 'google',
      CHAT_MODEL_ID: 'gemini-example',
      CHAT_BASE_URL: 'https://google-proxy.example.invalid/v1beta',
    }),
    async (url, init) => {
      assert.equal(
        String(url),
        'https://google-proxy.example.invalid/v1beta/models/gemini-example:streamGenerateContent?alt=sse',
      );
      assert.equal(
        new Headers(init?.headers).get('x-goog-api-key'),
        chatEnv.CHAT_API_KEY,
      );
      assert.equal(new Headers(init?.headers).has('authorization'), false);
      return new Response(
        `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '好。' }] }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } })}\n\n`,
        { headers: { 'content-type': 'text/event-stream' } },
      );
    },
  );
  for await (const _ of model.generate(input, signal(), async () => {})) {
  }
});

test('OpenAI 文档和问题使用同一向量配置，独立 Key、维度和非零校验', async () => {
  const config = readKnowledgeConfig(knowledgeEnv)!;
  const tasks: string[] = [];
  const services = createKnowledgeClients(
    config,
    async (url, init) => {
      tasks.push(String(url));
      assert.equal(
        String(url),
        'https://vectors.example.invalid/v1/embeddings',
      );
      assert.equal(
        new Headers(init?.headers).get('authorization'),
        `Bearer ${knowledgeEnv.EMBEDDING_API_KEY}`,
      );
      assert.deepEqual(JSON.parse(String(init?.body)), {
        model: knowledgeEnv.EMBEDDING_MODEL_ID,
        input: '原文',
        dimensions: 3,
      });
      return Response.json({ data: [{ index: 0, embedding: [3, 4, 0] }] });
    },
    async () => {
      throw new Error('不得重排');
    },
  );
  for (const task of ['RETRIEVAL_DOCUMENT', 'RETRIEVAL_QUERY'] as const) {
    const vector = await services.embed('原文', task, signal());
    assert.equal(vector.length, 3);
    assert.ok(Math.abs(vector[0]! - 0.6) < 1e-6);
  }
  assert.equal(tasks.length, 2);
  assert.equal(services.rerank, null);
  for (const vector of [
    [1, 0],
    [0, 0, 0],
    [null, 0, 1],
  ]) {
    const broken = createKnowledgeClients(
      config,
      async () => Response.json({ data: [{ index: 0, embedding: vector }] }),
      fetch,
    );
    await assert.rejects(broken.embed('原文', 'RETRIEVAL_QUERY', signal()));
  }
  const count = tasks.length;
  for (const value of ['', '界'.repeat(5334)])
    await assert.rejects(
      services.embed(value, 'RETRIEVAL_DOCUMENT', signal()),
      { code: 'EMBEDDING_INPUT_TOO_LONG' },
    );
  await assert.rejects(
    services.embed('原文', 'RETRIEVAL_QUERY', AbortSignal.abort()),
  );
  assert.equal(tasks.length, count);
});

test('siliconflow 重排使用指定 URL、Key 和型号，保持候选索引映射', async () => {
  const config = readKnowledgeConfig({
    ...knowledgeEnv,
    KNOWLEDGE_RERANK_ENABLED: 'true',
    RERANK_PROTOCOL: 'siliconflow',
    RERANK_BASE_URL: 'https://rank.example.invalid/v1',
    RERANK_API_KEY: 'synthetic-rank-key',
    RERANK_MODEL_ID: 'example/rerank',
    RERANK_PROJECT_ALIAS: 'rank-project',
    RERANK_RPM: '10',
    RERANK_TPM: '100000',
    RERANK_RPD: '100',
    KNOWLEDGE_MINIMUM_SCORE: '0.2',
  })!;
  let calls = 0;
  const client = createKnowledgeClients(config, fetch, async (url, init) => {
    calls++;
    assert.equal(String(url), 'https://rank.example.invalid/v1/rerank');
    assert.equal(
      new Headers(init?.headers).get('authorization'),
      'Bearer synthetic-rank-key',
    );
    assert.equal(JSON.parse(String(init?.body)).model, 'example/rerank');
    return Response.json({ results: [{ index: 0, relevance_score: 0.8 }] });
  });
  assert.deepEqual(await client.rerank!('问题', ['原文'], signal()), [
    { index: 0, score: 0.8 },
  ]);
  assert.equal(calls, 1);
});

test('profile 保持默认 Google 身份，区分服务地址且不包含 Key', () => {
  const old = {
    protocol: 'google' as const,
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'secret',
    model: 'gemini-embedding-001',
    dimensions: 768,
  };
  assert.deepEqual(createEmbeddingProfile(old), knowledgeEmbeddingProfile);
  const config = readKnowledgeConfig(knowledgeEnv)!;
  const current = createEmbeddingProfile(config.embedding);
  assert.notEqual(
    embeddingProfileKey(current),
    embeddingProfileKey(
      createEmbeddingProfile({
        ...config.embedding,
        baseURL: 'https://another.example.invalid/v1',
      }),
    ),
  );
  assert.equal(
    embeddingProfileKey(current),
    embeddingProfileKey(
      createEmbeddingProfile({ ...config.embedding, apiKey: 'another-key' }),
    ),
  );
  assert.ok(!JSON.stringify(current).includes(config.embedding.apiKey));
});

test('向量用途绑定协议，生成用途按允许状态判断', () => {
  const manifest = approvedKnowledge('provider-policy');

  const snapshot = () => [
    {
      sourceId: manifest.sourceId,
      version: manifest.version,
      hash: manifestHash(manifest),
      metadata: manifest,
    },
  ];

  assert.equal(
    filterKnowledgeSources(snapshot(), ['remoteEmbedding'], {
      remoteEmbedding: 'openai',
    }).length,
    0,
  );
  manifest.retrievalPolicy.purposes.remoteEmbedding.provider = 'openai';
  assert.equal(
    filterKnowledgeSources(snapshot(), ['remoteEmbedding'], {
      remoteEmbedding: 'openai',
    }).length,
    1,
  );
  assert.equal(
    filterKnowledgeSources(snapshot(), ['remoteGeneration']).length,
    1,
  );
  manifest.retrievalPolicy.purposes.remoteGeneration.status = 'denied';
  assert.equal(
    filterKnowledgeSources(snapshot(), ['remoteGeneration']).length,
    0,
  );
});
