import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createVectorRepository } from '../src/knowledge/vector-repository.js';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import {
  createEmbeddingProfile,
  embeddingProfileKey,
} from '../src/knowledge/embedding-profile.js';
import { manifestHash } from '../src/knowledge/manifest.js';
import {
  indexKnowledge,
  retrieveKnowledge,
} from '../src/knowledge/pipeline.js';
import {
  createIndexWorker,
  enqueueIndex,
} from '../src/knowledge/admin/jobs.js';
import { inspectReadiness } from '../src/knowledge/admin/inspection.js';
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
import { requiredKnowledgePurposes } from '../src/knowledge/usage-policy.js';

test('Google 向量独立于聊天端点，检索按生成用途状态筛选', async (t) => {
  const { db } = await createKnowledgeDatabase(t);
  const env = {
    ...knowledgeEnv,
    EMBEDDING_PROTOCOL: 'google',
  };
  const approved = approvedKnowledge('approved-source');
  const unknown = approvedKnowledge('unknown-source');
  const denied = approvedKnowledge('denied-source');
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
  const sources = createKnowledgeRepository(db);
  const purposes = requiredKnowledgePurposes(false);
  for (const manifest of [approved, unknown, denied]) {
    await sources.import(manifest, 0);
    await indexKnowledge(
      db,
      services,
      manifest.sourceId,
      manifestHash(manifest),
      AbortSignal.timeout(5000),
    );
  }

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
  const active = createVectorRepository(
    db,
    services.profile,
    services.providers,
  );
  await active.commitWithCitations(ids, ids, 30, async () => {}, purposes);
  assert.equal(
    (await createVectorRepository(db).citations(ids, ids, 30, purposes)).length,
    1,
  );
  const next = { ...approved, version: 'version-2' };
  await sources.import(next, 1);
  await indexKnowledge(
    db,
    services,
    next.sourceId,
    manifestHash(next),
    AbortSignal.timeout(5000),
  );
  assert.deepEqual(
    (await query()).map(({ version }) => version),
    [next.version],
  );
  await assert.rejects(active.citations(ids, ids, 30, purposes), {
    code: 'CITATION_UNAVAILABLE',
  });
});

test('配置化向量：正式仓储、检索、管理就绪及队列均绑定当前 profile', async (t) => {
  const { db, pool } = await createKnowledgeDatabase(t);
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
  const sources = createKnowledgeRepository(db);
  const manifest = approvedKnowledge('configurable-profile');
  manifest.retrievalPolicy.purposes.remoteEmbedding.provider = 'openai';
  manifest.retrievalPolicy.purposes.remoteGeneration.provider = 'openai';
  await sources.import(manifest, 0);
  const hash = manifestHash(manifest);
  assert.equal(
    (
      await indexKnowledge(
        db,
        services,
        manifest.sourceId,
        hash,
        AbortSignal.timeout(5000),
      )
    ).duplicate,
    false,
  );
  assert.equal(
    (
      await indexKnowledge(
        db,
        services,
        manifest.sourceId,
        hash,
        AbortSignal.timeout(5000),
      )
    ).duplicate,
    true,
  );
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
  assert.equal(
    (await inspectReadiness(db, manifest, true, false, false, services))
      .eligible,
    true,
  );

  const next = createEmbeddingProfile({
    ...connection,
    baseURL: 'https://another.example.invalid/v1',
  });
  const nextServices = { ...services, profile: next };
  assert.equal(
    (await inspectReadiness(db, manifest, true, false, false, nextServices))
      .indexed,
    false,
  );
  assert.deepEqual(
    await createVectorRepository(db, next, providers).search(
      next,
      [1, 0, 0],
      30,
    ),
    [],
  );
  await assert.rejects(
    createVectorRepository(db, next, providers).search(profile, [1, 0, 0], 30),
    { code: 'INVALID_EMBEDDING_PROFILE' },
  );

  const first = await enqueueIndex(
    db,
    'synthetic-admin',
    manifest.sourceId,
    hash,
    randomUUID(),
    services,
  );
  const duplicate = await enqueueIndex(
    db,
    'synthetic-admin',
    manifest.sourceId,
    hash,
    randomUUID(),
    services,
  );
  assert.equal(first.id, duplicate.id);
  const worker = createIndexWorker(db, nextServices);
  try {
    await worker.tick();
  } finally {
    await worker.close();
  }
  const [failed] = (
    await pool.query('SELECT error_code FROM knowledge_jobs WHERE id=$1', [
      first.id,
    ])
  ).rows;
  assert.equal(failed.error_code, 'INDEX_PROFILE_CHANGED');
  const second = await enqueueIndex(
    db,
    'synthetic-admin',
    manifest.sourceId,
    hash,
    randomUUID(),
    nextServices,
  );
  assert.notEqual(second.id, first.id);
  const currentWorker = createIndexWorker(db, nextServices);
  try {
    await currentWorker.tick();
  } finally {
    await currentWorker.close();
  }
  assert.equal(
    (
      await pool.query('SELECT status FROM knowledge_jobs WHERE id=$1', [
        second.id,
      ])
    ).rows[0].status,
    'completed',
  );
  const profiles = (
    await pool.query('SELECT DISTINCT profile_key FROM knowledge_chunk_vectors')
  ).rows.map((row) => row.profile_key);
  assert.ok(profiles.includes(embeddingProfileKey(profile)));
  assert.ok(profiles.includes(embeddingProfileKey(next)));

  const blocked = approvedKnowledge('google-only');
  await sources.import(blocked, 0);
  const before = embeddings;
  await assert.rejects(
    indexKnowledge(
      db,
      services,
      blocked.sourceId,
      manifestHash(blocked),
      AbortSignal.timeout(5000),
    ),
    { code: 'SOURCE_UNAVAILABLE' },
  );
  assert.equal(embeddings, before);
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
