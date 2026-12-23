import { action } from '../src/knowledge/admin/worker.js';
import {
  verify,
  candidates,
  coverage,
} from '../src/knowledge/admin/evidence.js';
import { seedLibrary } from './helpers/knowledge-database.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createEmbeddingProfile } from '../src/knowledge/embedding-profile.js';
import { retrieveKnowledge } from '../src/knowledge/pipeline.js';
import type { KnowledgeServices } from '../src/knowledge/clients.js';
import {
  approvedKnowledge,
  createKnowledgeDatabase,
} from './helpers/knowledge-database.js';
import { createContextApp } from './helpers/context-app.js';
import { readModelConfig } from '../src/models/config.js';
import { chatEnv, knowledgeEnv } from './helpers/provider-config.js';
import { readKnowledgeConfig } from '../src/knowledge/config.js';
import { createKnowledgeServices } from '../src/knowledge/services.js';

test('Google 向量独立于聊天端点，检索按生成用途状态筛选', async (t) => {
  const { db } = await createKnowledgeDatabase(t);
  const env = {
    ...knowledgeEnv,
    EMBEDDING_PROTOCOL: 'google',
  };
  const approved = approvedKnowledge('approved-source', '可以轮流玩小车。');
  const unknown = approvedKnowledge('unknown-source', '可以轮流玩球。');
  const denied = approvedKnowledge('denied-source', '可以轮流玩积木。');
  unknown.retrievalPolicy.purposes.remoteGeneration.status = 'unknown';
  denied.retrievalPolicy.purposes.remoteGeneration.status = 'denied';
  const config = readKnowledgeConfig(env)!;
  assert.equal(readModelConfig(env).protocol, 'openai');
  assert.deepEqual(
    readKnowledgeConfig({
      ...env,
      CHAT_PROTOCOL: 'google',
      CHAT_BASE_URL: 'https://chat.example.invalid/other',
    }),
    config,
  );
  const actual = createKnowledgeServices(db, config);
  const services = { ...actual, embed: async () => [1, 0, 0] };
  for (const m of [approved, unknown, denied])
    await seedLibrary(db, m, [1, 0, 0], services);

  const query = () =>
    retrieveKnowledge(
      db,
      services,
      '如何轮流？',
      30,
      AbortSignal.timeout(5000),
      async () => {},
    );

  const hits = await query();
  assert.deepEqual(
    hits.map(({ sourceId }) => sourceId),
    [approved.sourceId],
  );
  const ids = hits.map(({ id }) => id);
  assert.equal((await verify(db, ids, 30, services)).length, 1);
  const next = { ...approved, version: 'version-2' };
  await action(db, approved.sourceId, { action: 'disable', revision: 1 });
  await seedLibrary(
    db,
    { ...next, sourceId: 'replacement' },
    [1, 0, 0],
    services,
  );
  assert.deepEqual(
    (await query()).map(({ sourceId }) => sourceId),
    ['replacement'],
  );
  await assert.rejects(verify(db, ids, 30, services), {
    code: 'CITATION_UNAVAILABLE',
  });
});

test('配置化向量：新版资料检索、覆盖率和引用均绑定当前 profile', async (t) => {
  const { db } = await createKnowledgeDatabase(t);
  const connection = {
    protocol: 'openai' as const,
    baseURL: 'https://vectors.example.invalid/v1',
    apiKey: 'synthetic',
    model: 'example/vector',
    dimensions: 3,
  };
  const profile = createEmbeddingProfile(connection);
  const providers = {
    remoteEmbedding: 'openai',
    remoteRerank: 'siliconflow',
  };
  let embeddings = 0;
  const services: KnowledgeServices = {
    profile,
    providers,
    minimumScore: 0.5,
    rerank: null,
    embed: async () => {
      embeddings++;
      return [1, 0, 0];
    },
  };
  const manifest = approvedKnowledge(
    'configurable-profile',
    '可以轮流玩小车。',
  );
  await seedLibrary(db, manifest, null, services);
  assert.equal(embeddings, 1);
  const selected = await retrieveKnowledge(
    db,
    services,
    '如何轮流？',
    30,
    AbortSignal.timeout(5000),
    async () => {},
  );
  assert.equal(selected.length, 1);
  assert.equal((await coverage(db, services, 30)).allowed, 1);
  const next = createEmbeddingProfile({
    ...connection,
    baseURL: 'https://another.example.invalid/v1',
  });
  const nextServices = { ...services, profile: next };
  assert.equal((await coverage(db, nextServices, 30)).allowed, 0);
  assert.deepEqual(await candidates(db, nextServices, 30, [1, 0, 0]), []);
  await assert.rejects(verify(db, [selected[0]!.id], 30, nextServices), {
    code: 'CITATION_UNAVAILABLE',
  });
  const before = embeddings;
  await assert.rejects(
    retrieveKnowledge(
      db,
      nextServices,
      '如何轮流？',
      30,
      AbortSignal.timeout(5000),
      async () => {},
      undefined,
      undefined,
      undefined,
      { sourceId: manifest.sourceId, excluded: 0 },
    ),
    { code: 'NO_KNOWLEDGE' },
  );
  assert.equal(embeddings, before);
  await seedLibrary(db, approvedKnowledge('new-profile'), null, nextServices);
  assert.deepEqual(
    (await candidates(db, nextServices, 30, [1, 0, 0])).map(
      (hit) => hit.chunk.sourceId,
    ),
    ['new-profile'],
  );
  assert.deepEqual(
    (await candidates(db, services, 30, [1, 0, 0])).map(
      (hit) => hit.chunk.sourceId,
    ),
    [manifest.sourceId],
  );
});

test('remote SSE、摘要迁移、行动保存及旧 Google 记录共存', async (t) => {
  const config = readModelConfig({
    ...chatEnv,
    CHAT_PROTOCOL: 'google',
    CHAT_MODEL_ID: 'gemini-example',
    CHAT_BASE_URL: 'https://google.example.invalid/v1beta',
    CONTEXT_SUMMARY_ENABLED: 'true',
  });
  const f = await createContextApp(t, { config });
  const owner = await f.actor();
  const id = await f.conversation(owner);
  await f.seed(owner, id);
  const result = await f.run(owner, id);
  const started = result.events[0]!;
  assert.equal(started.type, 'run.started');
  if (started.type !== 'run.started') throw new Error('缺少启动事件');
  assert.equal(started.mode, 'remote');
  assert.equal(started.protocolVersion, 3);
  assert.ok(
    result.events.some(
      (event) => event.type === 'answer.final' && event.result.saveAllowed,
    ),
  );
  assert.equal(
    (
      await f.pool.query(
        'SELECT mode FROM conversation_summaries WHERE conversation_id=$1',
        [id],
      )
    ).rows[0].mode,
    'remote',
  );
  const headers = {
    origin: 'http://127.0.0.1:5173',
    'x-csrf-protection': '1',
    cookie: owner.cookie,
  };
  const draft = await f.app.inject({
    method: 'GET',
    url: `/api/runs/${started.runId}/action-draft`,
    headers,
  });
  assert.equal(draft.statusCode, 200, draft.body);
  const value = draft.json();
  const saved = await f.app.inject({
    method: 'POST',
    url: '/api/actions',
    headers,
    payload: {
      operationId: randomUUID(),
      source: value.source,
      title: '一起阅读',
      steps: value.steps,
      conditions: '成人陪同',
    },
  });
  assert.equal(saved.statusCode, 201, saved.body);
  await f.pool.query("UPDATE runs SET mode='google' WHERE id=$1", [
    started.runId,
  ]);
  const old = await f.app.inject({
    method: 'GET',
    url: `/api/runs/${started.runId}`,
    headers,
  });
  assert.equal(old.statusCode, 200, old.body);
});

test('向量和重排日志使用各自配置，只在额度预留通过后记录实际尝试', async (t) => {
  const { db, pool } = await createKnowledgeDatabase(t);
  const logs: {
    stage: string;
    protocol: string;
    model: string;
    project: string;
    attempt: number;
  }[] = [];
  t.mock.method(console, 'info', (line: string) => logs.push(JSON.parse(line)));
  const env = {
    ...knowledgeEnv,
    KNOWLEDGE_RERANK_ENABLED: 'true',
    RERANK_PROTOCOL: 'siliconflow',
    RERANK_BASE_URL: 'https://rank.example.invalid/v1',
    RERANK_API_KEY: 'synthetic-rank',
    RERANK_MODEL_ID: 'example/rank',
    RERANK_PROJECT_ALIAS: 'rank-project',
    RERANK_RPM: '10',
    RERANK_TPM: '100000',
    RERANK_RPD: '100',
    KNOWLEDGE_MINIMUM_SCORE: '0.2',
  };
  const config = readKnowledgeConfig(env)!;
  let calls = 0;
  const services = createKnowledgeServices(db, config, async (url) => {
    calls++;
    assert.equal(logs.length, calls);
    const reserved = (
      await pool.query(
        "SELECT count(*) FROM model_quota_buckets WHERE dimension='rpd'",
      )
    ).rows[0].count;
    assert.equal(Number(reserved), calls);
    return String(url).endsWith('/embeddings')
      ? Response.json({ data: [{ index: 0, embedding: [1, 0, 0] }] })
      : Response.json({ results: [{ index: 0, relevance_score: 1 }] });
  });
  await services.embed(
    'private-input',
    'RETRIEVAL_QUERY',
    AbortSignal.timeout(5000),
  );
  await services.rerank!(
    'private-query',
    ['private-document'],
    AbortSignal.timeout(5000),
  );
  assert.deepEqual(
    logs.map(({ stage, protocol, model, project, attempt }) => ({
      stage,
      protocol,
      model,
      project,
      attempt,
    })),
    [
      {
        stage: 'embedding',
        protocol: 'openai',
        model: env.EMBEDDING_MODEL_ID,
        project: env.EMBEDDING_PROJECT_ALIAS,
        attempt: 1,
      },
      {
        stage: 'rerank',
        protocol: 'siliconflow',
        model: env.RERANK_MODEL_ID,
        project: env.RERANK_PROJECT_ALIAS,
        attempt: 1,
      },
    ],
  );
  assert.doesNotMatch(JSON.stringify(logs), /private|synthetic|https:/);
  assert.ok(logs.every((line) => !('reasoningEffort' in line)));
  const blocked = createKnowledgeServices(
    db,
    { ...config, embeddingRpm: 1 },
    async () => {
      throw new Error('不得发出请求');
    },
  );
  await assert.rejects(
    blocked.embed(
      'private-input',
      'RETRIEVAL_QUERY',
      AbortSignal.timeout(5000),
    ),
    { code: 'KNOWLEDGE_RATE_LIMITED' },
  );
  assert.equal(logs.length, 2);
});
