import type { ModelAdapter } from '../../src/models/models.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import {
  isStreamEvent,
  todayInShanghai,
  type StreamEvent,
} from '@parenting/contracts';
import { createAuth } from '../../src/auth/auth.js';
import { buildApp } from '../../src/app.js';
import { readAuthConfig } from '../../src/config.js';
import { readModelConfig } from '../../src/models/config.js';
import { createKnowledgeRepository } from '../../src/knowledge/repository.js';
import { createVectorRepository } from '../../src/knowledge/vector-repository.js';
import { prepareKnowledgeChunks } from '../../src/knowledge/chunks.js';
import {
  manifestHash,
  type KnowledgeManifest,
} from '../../src/knowledge/manifest.js';
import { knowledgeEmbeddingProfile } from '../../src/knowledge/embedding-profile.js';
import type { KnowledgeServices } from '../../src/knowledge/clients.js';
import {
  approvedKnowledge,
  createKnowledgeDatabase,
  testVector,
} from './knowledge-database.js';

let address = 10;

export function readFrames(body: string): StreamEvent[] {
  return body
    .split('\n\n')
    .filter((frame) => frame.includes('data: '))
    .map((frame) => {
      const value: unknown = JSON.parse(
        frame
          .split('\n')
          .find((line) => line.startsWith('data: '))!
          .slice(6),
      );
      assert.ok(isStreamEvent(value));
      return value;
    });
}

export async function createExcerptApp(
  t: TestContext,
  modelConfig = readModelConfig({ MODEL_MODE: 'fixture' }),
  adapter?: ModelAdapter,
  origins?: { baseURL: string; previewOrigin: string },
) {
  const database = await createKnowledgeDatabase(t);
  const { db, pool, cleanup } = database;
  const authConfig = readAuthConfig({
    BETTER_AUTH_SECRET: 'fictional-extract-app-secret-32-characters',
    AUTH_BASE_URL: origins?.baseURL ?? 'http://127.0.0.1:5173',
    AUTH_TRUSTED_ORIGINS: origins?.previewOrigin ?? 'http://127.0.0.1:4173',
  });
  const config =
    modelConfig.mode === 'fixture'
      ? { ...modelConfig, rpm: 100, tpm: 2_000_000 }
      : { ...modelConfig };
  const counts = { generations: 0, embeddings: 0 };
  const knowledge: KnowledgeServices = {
    minimumScore: 0.65,
    rerank: null,
    embed: async () => {
      counts.embeddings++;
      return testVector();
    },
  };
  const app = buildApp(
    {},
    {
      db,
      config: authConfig,
      auth: createAuth(db, authConfig),
      models: {
        config,
        knowledge,
        adapter: adapter ?? {
          async *generate(input, _signal, usage) {
            counts.generations++;
            if (typeof input === 'string') throw new Error('要求聊天输入');
            const chunks = input.knowledge ?? [];
            yield {
              delta: chunks.length
                ? chunks
                    .map(
                      (_, index) =>
                        `参考资料 ${index + 1}。[cite:K${index + 1}]`,
                    )
                    .join('\n\n')
                : '通用建议：请补充想讨论的活动。',
            };
            await usage({ inputTokens: 10, outputTokens: 10 });
          },
        },
      },
    },
  );
  cleanup.push(() => app.close());
  const headers = {
    origin: authConfig.baseURL,
    'content-type': 'application/json',
    'x-csrf-protection': '1',
  };

  async function actor() {
    const payload = {
      email: `excerpts-${randomUUID()}@example.invalid`,
      password: 'Fictional-password-2026',
      name: '虚构测试',
    };
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/sign-up/email',
          headers,
          payload,
          remoteAddress: `192.0.2.${address++}`,
        })
      ).statusCode,
      200,
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers,
      payload,
      remoteAddress: `192.0.2.${address++}`,
    });
    assert.equal(login.statusCode, 200);
    const cookies = login.headers['set-cookie'];
    return {
      id: login.json().user.id as string,
      email: payload.email,
      cookie: (Array.isArray(cookies) ? cookies : [cookies])
        .map((value) => String(value).split(';')[0])
        .join('; '),
    };
  }

  const owner = await actor();

  const call = (
    method: 'GET' | 'POST',
    url: string,
    payload?: object,
    cookie = owner.cookie,
  ) =>
    app.inject({
      method,
      url,
      headers: { ...headers, cookie },
      ...(payload ? { payload } : {}),
    });

  const conversation = async (months: number | null = 30) => {
    const response = await call('POST', '/api/conversations', {
      operationId: randomUUID(),
      kind: 'temporary',
      age:
        months === null
          ? null
          : { kind: 'manual', months, observedOn: todayInShanghai() },
      question: '虚构本地问题',
    });
    assert.equal(response.statusCode, 201);
    return response.json().id as string;
  };

  const sources = createKnowledgeRepository(db);
  const vectors = createVectorRepository(db);

  const seed = async (
    sourceId: string,
    text?: string,
    age?: { minMonths: number; maxMonths: number },
    change: Partial<KnowledgeManifest> = {},
  ) => {
    const input = { ...approvedKnowledge(sourceId, text, age), ...change };
    await sources.import(input, 0);
    await vectors.index(
      sourceId,
      manifestHash(input),
      knowledgeEmbeddingProfile,
      prepareKnowledgeChunks(input).map(() => testVector()),
    );
    return input;
  };

  const request = (message = '两岁半怎样轮流滚球？') => ({
    operationId: randomUUID(),
    expectedVersion: 1,
    message,
  });

  return {
    ...database,
    app,
    authConfig,
    config,
    counts,
    knowledge,
    owner,
    actor,
    call,
    conversation,
    sources,
    vectors,
    seed,
    request,
    headers,
  };
}
