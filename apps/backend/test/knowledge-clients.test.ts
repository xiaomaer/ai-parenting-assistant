import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKnowledgeClients } from '../src/knowledge/clients.js';
import { readKnowledgeConfig } from '../src/knowledge/config.js';

const keys = {
  embedding: {
    protocol: 'google' as const,
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'synthetic-google-key',
    model: 'gemini-embedding-001',
    dimensions: 768,
    project: 'google-test',
  },
  rerank: {
    protocol: 'siliconflow' as const,
    baseURL: 'https://api.siliconflow.cn/v1',
    apiKey: 'synthetic-rerank-key',
    model: 'BAAI/bge-reranker-v2-m3',
  },
  generationProtocol: 'google' as const,
  minimumScore: 0.2,
};
const vector = [3, 4, ...Array(766).fill(0)];

const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const signal = () => AbortSignal.timeout(3000);

test('知识配置默认关闭，启用要求两服务凭据、独立配额和显式评测值', () => {
  assert.equal(readKnowledgeConfig({}), null);
  const env = {
    KNOWLEDGE_ENABLED: 'true',
    KNOWLEDGE_RERANK_ENABLED: 'true',
    GOOGLE_GENERATIVE_AI_API_KEY: keys.embedding.apiKey,
    SILICONFLOW_API_KEY: keys.rerank.apiKey,
    MODEL_PROJECT_ALIAS: 'google-test',
    RERANK_PROJECT_ALIAS: 'rerank-test',
    EMBEDDING_RPM: '10',
    EMBEDDING_TPM: '100000',
    EMBEDDING_RPD: '100',
    RERANK_RPM: '20',
    RERANK_TPM: '100000',
    RERANK_RPD: '200',
    KNOWLEDGE_MINIMUM_SCORE: '0.2',
  };
  assert.equal(readKnowledgeConfig(env)?.embeddingRpm, 10);
  const config = readKnowledgeConfig(env);
  assert.ok(config?.rerankEnabled);
  assert.equal(config.rerankRpd, 200);
  assert.ok(
    readKnowledgeConfig({
      ...env,
      GOOGLE_DATA_POLICY_CONFIRMED: 'false',
      SILICONFLOW_DATA_POLICY_CONFIRMED: 'false',
      KNOWLEDGE_FREE_TIER_CONFIRMED: 'false',
    })?.rerankEnabled,
  );
  for (const name of [
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'SILICONFLOW_API_KEY',
    'EMBEDDING_RPM',
    'RERANK_TPM',
    'KNOWLEDGE_MINIMUM_SCORE',
    'RERANK_PROJECT_ALIAS',
  ])
    assert.throws(
      () => readKnowledgeConfig({ ...env, [name]: '' }),
      (error) =>
        error instanceof Error &&
        !error.message.includes(keys.embedding.apiKey),
    );
  for (const change of [
    { KNOWLEDGE_ENABLED: 'yes' },
    { EMBEDDING_RPM: '-1' },
    { KNOWLEDGE_MINIMUM_SCORE: 'NaN' },
  ])
    assert.throws(() => readKnowledgeConfig({ ...env, ...change }));
});

test('重排默认关闭，无硅基配置也可启用；两种分数不互用，开关必须显式布尔字符串', () => {
  const base = {
    KNOWLEDGE_ENABLED: 'true',
    GOOGLE_GENERATIVE_AI_API_KEY: keys.embedding.apiKey,
    MODEL_PROJECT_ALIAS: 'google-test',
    EMBEDDING_RPM: '10',
    EMBEDDING_TPM: '100000',
    EMBEDDING_RPD: '100',
    KNOWLEDGE_MINIMUM_SIMILARITY: '0.65',
  };
  const off = readKnowledgeConfig(base);
  assert.ok(off && !off.rerankEnabled);
  assert.equal(off.minimumScore, 0.65);
  assert.equal('siliconflowKey' in off, false);
  assert.equal(
    readKnowledgeConfig({
      ...base,
      GOOGLE_DATA_POLICY_CONFIRMED: 'false',
      KNOWLEDGE_FREE_TIER_CONFIRMED: 'false',
    })?.rerankEnabled,
    false,
  );
  for (const change of [
    { KNOWLEDGE_RERANK_ENABLED: 'yes' },
    { KNOWLEDGE_RERANK_ENABLED: 'true' },
    { KNOWLEDGE_MINIMUM_SIMILARITY: '' },
    { KNOWLEDGE_MINIMUM_SIMILARITY: '1.1' },
  ])
    assert.throws(() => readKnowledgeConfig({ ...base, ...change }));
  assert.throws(() =>
    readKnowledgeConfig({
      ...base,
      KNOWLEDGE_MINIMUM_SIMILARITY: '',
      KNOWLEDGE_MINIMUM_SCORE: '0.9',
    }),
  );
  let calls = 0;

  const transport: typeof fetch = async () => {
    calls++;
    throw new Error('不得出站');
  };

  const client = createKnowledgeClients(
    { ...keys, rerank: undefined, minimumScore: 0.65 },
    transport,
    transport,
  );
  assert.equal(client.rerank, null);
  assert.equal(calls, 0);
});

test('Google SDK逐片段输入与文档/查询任务、768维和归一化实际出现在传输中', async () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];

  const transport: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, body: JSON.parse(String(init?.body)) });
    return response(
      url.endsWith(':countTokens')
        ? { totalTokens: 42 }
        : { embedding: { values: vector } },
    );
  };

  const client = createKnowledgeClients(keys, transport, async () => {
    throw new Error('不得调用重排');
  });
  for (const task of ['RETRIEVAL_DOCUMENT', 'RETRIEVAL_QUERY'] as const) {
    const result = await client.embed('标题\n小节\n虚构正文。', task, signal());
    assert.equal(result.length, 768);
    assert.ok(Math.abs(Math.hypot(...result) - 1) < 1e-6);
    const request = calls.at(-1)!;
    assert.match(request.url, /gemini-embedding-001:embedContent$/);
    assert.equal(request.body.taskType, task);
    assert.equal(request.body.outputDimensionality, 768);
    assert.deepEqual(request.body.content, {
      parts: [{ text: '标题\n小节\n虚构正文。' }],
    });
  }
  assert.equal(calls.length, 4);
  assert.ok(calls[0]!.url.endsWith(':countTokens'));
});

test('完整输入超限或计数异常时零embedding，不用字符长度冒充token数', async () => {
  for (const body of [{ totalTokens: 2049 }, { totalTokens: -1 }, {}]) {
    let calls = 0;

    const transport: typeof fetch = async () => {
      calls++;
      return response(body);
    };

    const client = createKnowledgeClients(keys, transport, transport);
    await assert.rejects(
      client.embed('短文本也可能超限', 'RETRIEVAL_DOCUMENT', signal()),
    );
    assert.equal(calls, 1);
  }
});

test('Google响应维度、全零及非法数值拒绝，服务错误脱敏且不重试', async () => {
  for (const values of [
    [1, 0, 0],
    Array(768).fill(0),
    [null, ...Array(767).fill(0)],
  ]) {
    let calls = 0;

    const transport: typeof fetch = async (input) => {
      calls++;
      return response(
        String(input).endsWith(':countTokens')
          ? { totalTokens: 20 }
          : { embedding: { values } },
      );
    };

    await assert.rejects(
      createKnowledgeClients(keys, transport, transport).embed(
        '虚构',
        'RETRIEVAL_QUERY',
        signal(),
      ),
    );
    assert.equal(calls, 2);
  }
  let calls = 0;

  const broken: typeof fetch = async () => {
    calls++;
    throw new Error('secret SQL and private text');
  };

  await assert.rejects(
    createKnowledgeClients(keys, broken, broken).embed(
      '虚构',
      'RETRIEVAL_QUERY',
      signal(),
    ),
    (error) =>
      error instanceof Error && !/secret|SQL|private/.test(error.message),
  );
  assert.equal(calls, 1);
});

test('硅基流动一次批量重排，仅映射合法索引，不采纳返回的正文', async () => {
  let calls = 0;

  const transport: typeof fetch = async (input, init) => {
    calls++;
    assert.equal(String(input), 'https://api.siliconflow.cn/v1/rerank');
    assert.equal(init?.redirect, 'error');
    assert.deepEqual(JSON.parse(String(init?.body)), {
      model: 'BAAI/bge-reranker-v2-m3',
      query: '如何轮流？',
      documents: ['虚构甲', '虚构乙'],
      top_n: 2,
      return_documents: false,
    });
    return response({
      results: [
        {
          index: 1,
          relevance_score: 0.8,
          document: { text: '供应商替换正文' },
        },
        { index: 0, relevance_score: 0.3 },
      ],
    });
  };

  const client = createKnowledgeClients(keys, transport, transport);
  assert.deepEqual(
    await client.rerank!('如何轮流？', ['虚构甲', '虚构乙'], signal()),
    [
      { index: 1, score: 0.8 },
      { index: 0, score: 0.3 },
    ],
  );
  assert.deepEqual(await client.rerank!('无候选', [], signal()), []);
  assert.equal(calls, 1);
});

test('重排重复/越界/缺项/无效分数响应拒绝，零自动重试', async () => {
  for (const results of [
    [],
    [
      { index: 0, relevance_score: 1 },
      { index: 0, relevance_score: 0 },
    ],
    [
      { index: 0, relevance_score: 1 },
      { index: 2, relevance_score: 1 },
    ],
    [
      { index: 0, relevance_score: null },
      { index: 1, relevance_score: 1 },
    ],
  ]) {
    let calls = 0;

    const transport: typeof fetch = async () => {
      calls++;
      return response({ results });
    };

    await assert.rejects(
      createKnowledgeClients(keys, transport, transport).rerank!(
        '问题',
        ['甲', '乙'],
        signal(),
      ),
      { code: 'INVALID_RERANK' },
    );
    assert.equal(calls, 1);
  }
});

test('已取消请求不出站，等待中取消传递给上游', async () => {
  const controller = new AbortController();
  controller.abort(new Error('cancelled'));
  let calls = 0;

  const transport: typeof fetch = async () => {
    calls++;
    return response({});
  };

  const client = createKnowledgeClients(keys, transport, transport);
  await assert.rejects(
    client.embed('虚构', 'RETRIEVAL_QUERY', controller.signal),
    /cancelled/,
  );
  await assert.rejects(
    client.rerank!('虚构', ['资料'], controller.signal),
    /cancelled/,
  );
  assert.equal(calls, 0);
  const waiting = new AbortController();

  const pendingFetch: typeof fetch = async (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener(
        'abort',
        () => reject(init.signal!.reason),
        { once: true },
      );
      queueMicrotask(() => waiting.abort(new Error('stopped')));
    });

  await assert.rejects(
    createKnowledgeClients(keys, pendingFetch, pendingFetch).embed(
      '虚构',
      'RETRIEVAL_QUERY',
      waiting.signal,
    ),
    /stopped/,
  );
});
