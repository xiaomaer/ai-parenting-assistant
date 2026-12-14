import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { createVectorRepository } from '../src/knowledge/vector-repository.js';
import { knowledgeEmbeddingProfile } from '../src/knowledge/embedding-profile.js';
import { manifestHash } from '../src/knowledge/manifest.js';
import {
  retrieveKnowledge,
  knowledgeInput,
} from '../src/knowledge/pipeline.js';
import { createKnowledgeServices } from '../src/knowledge/services.js';
import type { KnowledgeConfig } from '../src/knowledge/config.js';
import type { KnowledgeServices } from '../src/knowledge/clients.js';
import {
  approvedKnowledge,
  createKnowledgeDatabase,
  resetKnowledge,
  testVector,
} from './helpers/knowledge-database.js';

test('正式检索管线：召回、重排、完整卡和出站阶段隔离', async (t) => {
  const { db, pool } = await createKnowledgeDatabase(t);
  const sources = createKnowledgeRepository(db);
  const vectors = createVectorRepository(db);
  t.beforeEach(() => resetKnowledge(pool));

  const seed = async (id: string, text = `虚构内容${id}。`) => {
    const value = approvedKnowledge(id, text);
    await sources.import(value, 0);
    await vectors.index(id, manifestHash(value), knowledgeEmbeddingProfile, [
      testVector(),
    ]);
    return value;
  };

  const defaults: KnowledgeServices = {
    minimumScore: 0.2,
    embed: async (_text, task) => {
      assert.equal(task, 'RETRIEVAL_QUERY');
      return testVector();
    },
    rerank: async (_query, docs) =>
      docs.map((_doc, index) => ({ index, score: 1 })),
  };

  const retrieve = (
    services: KnowledgeServices = defaults,
    signal = AbortSignal.timeout(5000),
    check = async () => {},
  ) => retrieveKnowledge(db, services, '虚构轮流问题', 6, signal, check);

  await t.test(
    '真实养育表达和网址通过基础检查，原文进入查询而非要求虚构改写',
    async () => {
      await seed('real-wording');
      for (const query of [
        '我女儿4岁，最近不愿去幼儿园',
        '孩子发烧需要观察什么？',
        '参考 https://example.invalid',
      ]) {
        let sent = '';
        const selected = await retrieveKnowledge(
          db,
          {
            ...defaults,
            embed: async (text) => {
              sent = text;
              return testVector();
            },
          },
          query,
          6,
          AbortSignal.timeout(5000),
          async () => {},
        );
        assert.equal(sent, query);
        assert.equal(selected.length, 1);
      }
    },
  );

  await t.test(
    '关闭重排只按向量顺序Top5，不要求重排许可，并使用余弦阈值',
    async () => {
      for (let i = 0; i < 7; i++) {
        const value = approvedKnowledge(
          `vector-only-${i}`,
          `虚构向量顺序${i}。`,
        );
        value.retrievalPolicy.purposes.remoteRerank.status = 'denied';
        await sources.import(value, 0);
        await vectors.index(
          value.sourceId,
          manifestHash(value),
          knowledgeEmbeddingProfile,
          [testVector(1, i)],
        );
      }
      const onlyVector = { ...defaults, minimumScore: 0, rerank: null };
      const selected = await retrieve(onlyVector);
      assert.deepEqual(
        selected.map((chunk) => chunk.sourceId),
        Array.from({ length: 5 }, (_, i) => `vector-only-${i}`),
      );
      assert.equal(
        (await retrieve({ ...onlyVector, minimumScore: 0.9 })).length,
        1,
      );
      await assert.rejects(retrieve(defaults), { code: 'NO_KNOWLEDGE' });
      await assert.rejects(retrieve({ ...onlyVector, minimumScore: 1.01 }), {
        code: 'NO_KNOWLEDGE',
      });
    },
  );
  await t.test(
    'Top20一次重排，供应商顺序不能覆盖分数，确定平局最多Top5',
    async () => {
      for (let i = 0; i < 23; i++) await seed(`candidate-${i}`);
      const offered = await vectors.search(
        knowledgeEmbeddingProfile,
        testVector(),
        6,
      );
      let calls = 0;
      const selected = await retrieve({
        ...defaults,
        rerank: async (query, docs) => {
          calls++;
          assert.equal(query, '虚构轮流问题');
          assert.equal(docs.length, 20);
          assert.deepEqual(
            docs,
            offered.map((hit) => knowledgeInput(hit.chunk)),
          );
          return docs
            .map((_doc, index) => ({ index, score: index >= 15 ? 1 : 0 }))
            .reverse();
        },
      });
      assert.equal(calls, 1);
      assert.deepEqual(
        selected.map((chunk) => chunk.id),
        offered.slice(15).map((hit) => hit.chunk.id),
      );
    },
  );
  await t.test(
    '正文去重、不足不补足，摘录不依赖生成预算，阈值仍生效',
    async () => {
      await seed('duplicate-a', '完全相同的虚构正文。');
      await seed('duplicate-b', '完全相同的虚构正文。');
      const selected = await retrieve();
      assert.equal(selected.length, 1);
      await assert.rejects(retrieve({ ...defaults, minimumScore: 2 }), {
        code: 'NO_KNOWLEDGE',
      });
    },
  );
  await t.test('空候选不调用重排，非法映射不可静默降级', async () => {
    let calls = 0;
    const services = {
      ...defaults,
      rerank: async () => {
        calls++;
        return [];
      },
    };
    await assert.rejects(retrieve(services), { code: 'NO_KNOWLEDGE' });
    assert.equal(calls, 0);
    await seed('mapping');
    for (const ranks of [
      [],
      [{ index: 1, score: 1 }],
      [{ index: 0, score: NaN }],
    ])
      await assert.rejects(
        retrieve({ ...defaults, rerank: async () => ranks }),
        { code: 'INVALID_RERANK' },
      );
  });
  await t.test(
    'embedding等待撤下及重排等待撤下，迟到结果均不可进入prompt',
    async () => {
      const source = await seed('before-rerank');
      let reranks = 0;
      await assert.rejects(
        retrieve({
          ...defaults,
          embed: async () => {
            await sources.withdraw(source.sourceId, 1, '虚构撤下');
            return testVector();
          },
          rerank: async () => {
            reranks++;
            return [];
          },
        }),
        { code: 'NO_KNOWLEDGE' },
      );
      assert.equal(reranks, 0);
      const other = await seed('during-rerank');
      await assert.rejects(
        retrieve({
          ...defaults,
          rerank: async () => {
            await sources.withdraw(other.sourceId, 1, '虚构撤下');
            return [{ index: 0, score: 1 }];
          },
        }),
        { code: 'CITATION_UNAVAILABLE' },
      );
    },
  );
  await t.test('各外部阶段取消与运行版本变化及时阻断后续阶段', async () => {
    await seed('cancel');
    for (const stage of ['embed', 'rerank'] as const) {
      const controller = new AbortController();
      let ranks = 0;
      const services = {
        ...defaults,
        embed: async () => {
          if (stage === 'embed') controller.abort(new Error('stopped'));
          return testVector();
        },
        rerank: async () => {
          ranks++;
          controller.abort(new Error('stopped'));
          return [{ index: 0, score: 1 }];
        },
      };
      await assert.rejects(retrieve(services, controller.signal), /stopped/);
      assert.equal(ranks, stage === 'embed' ? 0 : 1);
    }
    let checks = 0;
    let reranks = 0;
    await assert.rejects(
      retrieve(
        {
          ...defaults,
          rerank: async () => {
            reranks++;
            return [];
          },
        },
        AbortSignal.timeout(5000),
        async () => {
          if (++checks === 2) throw new Error('version changed');
        },
      ),
      /version changed/,
    );
    assert.equal(reranks, 0);
  });
});

test('正式服务传输：配额、429、超时、完整响应并发及脱敏', async (t) => {
  const { db, pool } = await createKnowledgeDatabase(t);
  t.beforeEach(() => pool.query('TRUNCATE model_quota_buckets'));
  const config: KnowledgeConfig = {
    rerankEnabled: true,
    embedding: {
      protocol: 'google',
      baseURL: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'fictional',
      model: 'gemini-embedding-001',
      dimensions: 768,
      project: 'google',
    },
    generationProtocol: 'google',
    rerank: {
      protocol: 'siliconflow',
      baseURL: 'https://api.siliconflow.cn/v1',
      apiKey: 'fictional',
      model: 'BAAI/bge-reranker-v2-m3',
    },
    rerankProject: 'siliconflow',
    embeddingRpm: 100,
    embeddingTpm: 100000,
    embeddingRpd: 100,
    rerankRpm: 100,
    rerankTpm: 100000,
    rerankRpd: 100,
    maxConcurrent: 1,
    minimumScore: 0.2,
  };
  await t.test('关闭重排真实服务工厂仅请求Google、不创建硅基配额', async () => {
    let calls = 0;
    const services = createKnowledgeServices(
      db,
      {
        rerankEnabled: false,
        embedding: { ...config.embedding, project: 'only-vector' },
        generationProtocol: 'google',
        rerank: undefined,
        embeddingRpm: 10,
        embeddingTpm: 100000,
        embeddingRpd: 100,
        maxConcurrent: 1,
        minimumScore: 0.65,
      },
      async (input) => {
        calls++;
        assert.ok(
          String(input).startsWith(
            'https://generativelanguage.googleapis.com/',
          ),
        );
        return Response.json(
          String(input).endsWith(':countTokens')
            ? { totalTokens: 10 }
            : { embedding: { values: testVector() } },
        );
      },
    );
    assert.equal(services.rerank, null);
    assert.equal(
      (
        await services.embed(
          '虚构问题',
          'RETRIEVAL_QUERY',
          AbortSignal.timeout(5000),
        )
      ).length,
      768,
    );
    assert.equal(calls, 2);
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM model_quota_buckets WHERE project LIKE 'rerank:%'",
        )
      ).rows[0].n,
      0,
    );
  });
  await t.test(
    '429与超时仅一次请求，未知消耗不释放预留且不暴露响应正文',
    async () => {
      for (const service of ['embed', 'rerank'] as const) {
        let calls = 0;
        const services = createKnowledgeServices(db, config, async () => {
          calls++;
          return new Response('private SQL text', { status: 429 });
        });

        const invoke = (signal: AbortSignal) =>
          service === 'embed'
            ? services.embed('虚构', 'RETRIEVAL_QUERY', signal)
            : services.rerank!('虚构', ['正文'], signal);

        await assert.rejects(
          invoke(AbortSignal.timeout(1000)),
          (error) =>
            error instanceof Error &&
            'code' in error &&
            error.code === 'KNOWLEDGE_RATE_LIMITED' &&
            !error.message.includes('private'),
        );
        assert.equal(calls, 1);
        let entered!: () => void;
        const inTransport = new Promise<void>((resolve) => {
          entered = resolve;
        });
        const timed = createKnowledgeServices(
          db,
          config,
          async (_url, init) =>
            new Promise((_resolve, reject) => {
              calls++;
              entered();
              init?.signal?.addEventListener(
                'abort',
                () => reject(init.signal!.reason),
                { once: true },
              );
            }),
        );
        const controller = new AbortController();
        const pending =
          service === 'embed'
            ? timed.embed('虚构', 'RETRIEVAL_QUERY', controller.signal)
            : timed.rerank!('虚构', ['正文'], controller.signal);
        await Promise.race([inTransport, pending]);
        const rejected = assert.rejects(pending, { name: 'TimeoutError' });
        controller.abort(new DOMException('timeout', 'TimeoutError'));
        await rejected;
        assert.equal(calls, 2);
      }
      const rows = (
        await pool.query(
          "SELECT project,sum(reserved)::int AS reserved FROM model_quota_buckets WHERE dimension='rpm' GROUP BY project ORDER BY project",
        )
      ).rows;
      assert.deepEqual(
        rows.map((row) => row.project),
        ['embedding:google', 'rerank:siliconflow'],
      );
      assert.ok(rows.every((row) => row.reserved === 2));
    },
  );
  await t.test(
    '并发名额持有到响应正文读完，拒绝的调用零传输，完成后释放',
    async () => {
      let finish!: () => void;
      let started!: () => void;
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      const blocked = new Promise<void>((resolve) => {
        finish = resolve;
      });
      let calls = 0;
      const services = createKnowledgeServices(db, config, async () => {
        calls++;
        return new Response(
          new ReadableStream({
            async start(controller) {
              started();
              await blocked;
              controller.enqueue(
                new TextEncoder().encode(
                  JSON.stringify({
                    results: [{ index: 0, relevance_score: 1 }],
                  }),
                ),
              );
              controller.close();
            },
          }),
        );
      });
      const pending = services.rerank!(
        '虚构',
        ['正文'],
        AbortSignal.timeout(5000),
      );
      await ready;
      await assert.rejects(
        services.rerank!('虚构', ['正文'], AbortSignal.timeout(5000)),
        { code: 'KNOWLEDGE_RATE_LIMITED' },
      );
      assert.equal(calls, 1);
      finish();
      await pending;
      await services.rerank!('虚构', ['正文'], AbortSignal.timeout(5000));
      assert.equal(calls, 2);
    },
  );
});
