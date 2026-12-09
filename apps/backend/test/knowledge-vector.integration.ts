import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { createVectorRepository } from '../src/knowledge/vector-repository.js';
import {
  knowledgeEmbeddingProfile as profile,
  embeddingProfileKey,
  normalizeEmbedding,
} from '../src/knowledge/embedding-profile.js';
import { manifestHash } from '../src/knowledge/manifest.js';
import { prepareKnowledgeChunks } from '../src/knowledge/chunks.js';
import { indexKnowledge } from '../src/knowledge/pipeline.js';
import { reserveKnowledgeQuota } from '../src/knowledge/quota.js';
import {
  createKnowledgeDatabase,
  approvedKnowledge,
  knowledgeMigrations,
  resetKnowledge,
  testVector,
} from './helpers/knowledge-database.js';

test('当前正式向量仓储：真实PostgreSQL迁移、原子索引及适龄召回', async (t) => {
  const { db, pool } = await createKnowledgeDatabase(t);
  const sources = createKnowledgeRepository(db);
  const vectors = createVectorRepository(db);

  const seed = async (
    value = approvedKnowledge('source'),
    embeddings = prepareKnowledgeChunks(value).map(() => testVector()),
  ) => {
    await sources.import(value, 0);
    await vectors.index(
      value.sourceId,
      manifestHash(value),
      profile,
      embeddings,
    );
    return value;
  };

  t.beforeEach(() => resetKnowledge(pool));
  await t.test(
    'pgvector十进制读回按float32比较，真实小数向量首次及重复索引不误判冲突',
    async () => {
      const vector = normalizeEmbedding(testVector(3, 4));
      const value = await seed(approvedKnowledge('float32-roundtrip'), [
        vector,
      ]);
      await vectors.index(value.sourceId, manifestHash(value), profile, [
        vector,
      ]);
      assert.equal((await vectors.search(profile, vector, 6)).length, 1);
      await assert.rejects(
        vectors.index(value.sourceId, manifestHash(value), profile, [
          normalizeEmbedding(testVector(4, 3)),
        ]),
        { code: 'VECTOR_CONFLICT' },
      );
    },
  );
  await t.test('空库与重复完整迁移，向量扩展及关系约束', async () => {
    await migrate(db, { migrationsFolder: knowledgeMigrations });
    assert.deepEqual(await vectors.search(profile, testVector(), 6), []);
    assert.equal(
      (
        await pool.query(
          "SELECT extname FROM pg_extension WHERE extname='vector'",
        )
      ).rowCount,
      1,
    );
    await assert.rejects(
      pool.query(
        "INSERT INTO knowledge_chunks(id,source_id,source_version,source_hash,min_months,max_months,chunk) VALUES('missing','no','v1','hash',0,72,'{}')",
      ),
    );
    await seed();
    await assert.rejects(
      pool.query(
        "UPDATE knowledge_chunk_vectors SET embedding='[0,0,0]'::vector",
      ),
    );
    await assert.rejects(
      pool.query('UPDATE knowledge_chunks SET min_months=73'),
    );
    await assert.rejects(
      vectors.search({ ...profile, dimensions: 3 }, testVector(), 6),
      { code: 'INVALID_EMBEDDING_PROFILE' },
    );
  });
  await t.test('整批、重复幂等、不同向量冲突及无效批次不留半批', async () => {
    const value = await seed(
      approvedKnowledge(
        'batch',
        '# 一\n第一份虚构依据。\n# 二\n第二份虚构依据。',
      ),
    );
    const hash = manifestHash(value);
    const before = (
      await pool.query('SELECT count(*)::int AS n FROM knowledge_chunk_vectors')
    ).rows[0].n;
    await vectors.index(value.sourceId, hash, profile, [
      testVector(),
      testVector(),
    ]);
    await assert.rejects(
      vectors.index(value.sourceId, hash, profile, [
        testVector(0, 1),
        testVector(),
      ]),
      { code: 'VECTOR_CONFLICT' },
    );
    await assert.rejects(vectors.index(value.sourceId, hash, profile, []), {
      code: 'INVALID_EMBEDDING_BATCH',
    });
    await assert.rejects(
      vectors.index(value.sourceId, 'a'.repeat(64), profile, [
        testVector(),
        testVector(),
      ]),
      { code: 'SOURCE_VERSION_CHANGED' },
    );
    assert.equal(
      (
        await pool.query(
          'SELECT count(*)::int AS n FROM knowledge_chunk_vectors',
        )
      ).rows[0].n,
      before,
    );
  });
  await t.test('数据库插入失败时片段与向量全部回滚', async () => {
    const value = approvedKnowledge('rollback');
    await sources.import(value, 0);
    await pool.query(
      "CREATE FUNCTION fail_vector() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fictional failure'; END $$",
    );
    await pool.query(
      'CREATE TRIGGER fail_vector BEFORE INSERT ON knowledge_chunk_vectors FOR EACH ROW EXECUTE FUNCTION fail_vector()',
    );
    try {
      await assert.rejects(
        vectors.index(value.sourceId, manifestHash(value), profile, [
          testVector(),
        ]),
      );
    } finally {
      await pool.query('DROP TRIGGER fail_vector ON knowledge_chunk_vectors');
      await pool.query('DROP FUNCTION fail_vector()');
    }
    assert.equal(
      (await pool.query('SELECT count(*)::int AS n FROM knowledge_chunks'))
        .rows[0].n,
      0,
    );
    assert.equal(
      (
        await pool.query(
          'SELECT count(*)::int AS n FROM knowledge_vector_profiles',
        )
      ).rows[0].n,
      0,
    );
  });
  await t.test(
    '完整索引重复执行零额外embedding，撤下期间迟到结果不得发布',
    async () => {
      const value = approvedKnowledge('index-service');
      await sources.import(value, 0);
      let calls = 0;
      const services = {
        minimumScore: 0,
        embed: async () => {
          calls++;
          return testVector();
        },
        rerank: async () => [],
      };
      await indexKnowledge(
        db,
        services,
        value.sourceId,
        manifestHash(value),
        AbortSignal.timeout(5000),
      );
      assert.equal(
        (
          await indexKnowledge(
            db,
            services,
            value.sourceId,
            manifestHash(value),
            AbortSignal.timeout(5000),
          )
        ).duplicate,
        true,
      );
      assert.equal(calls, 1);
      const next = approvedKnowledge('late');
      await sources.import(next, 0);
      await assert.rejects(
        indexKnowledge(
          db,
          {
            ...services,
            embed: async () => {
              await sources.withdraw(next.sourceId, 1, '虚构撤下');
              return testVector();
            },
          },
          next.sourceId,
          manifestHash(next),
          AbortSignal.timeout(5000),
        ),
        { code: 'SOURCE_UNAVAILABLE' },
      );
      assert.equal(
        (
          await pool.query(
            "SELECT count(*)::int AS n FROM knowledge_chunks WHERE source_id='late'",
          )
        ).rows[0].n,
        0,
      );
    },
  );
  await t.test('余弦精确顺序、稳定平局及Top20数量约束', async () => {
    for (let i = 0; i < 23; i++)
      await seed(approvedKnowledge('rank-' + i), [
        testVector(1, i < 3 ? 0 : i),
      ]);
    const hits = await vectors.search(profile, testVector(), 6);
    assert.equal(hits.length, 20);
    assert.ok(
      hits.every(
        (hit, index) =>
          index === 0 || hit.distance >= hits[index - 1]!.distance,
      ),
    );
    const tied = hits.slice(0, 3).map((hit) => hit.chunk.id);
    assert.deepEqual(tied, [...tied].sort());
    assert.equal((await vectors.search(profile, testVector(), 6, 2)).length, 2);
    for (const limit of [0, 21])
      await assert.rejects(vectors.search(profile, testVector(), 6, limit), {
        code: 'INVALID_SEARCH',
      });
  });
  await t.test(
    '固定月龄端点、未知年龄与超范围不夹取，旧配置不可混入',
    async () => {
      await seed(
        approvedKnowledge('six', '六个月虚构资料。', {
          minMonths: 6,
          maxMonths: 6,
        }),
      );
      await seed(approvedKnowledge('all'));
      assert.equal((await vectors.search(profile, testVector(), 6)).length, 2);
      for (const age of [7, null])
        assert.deepEqual(
          (await vectors.search(profile, testVector(), age)).map(
            (hit) => hit.chunk.sourceId,
          ),
          ['all'],
        );
      assert.deepEqual(await vectors.search(profile, testVector(), 83), []);
      await assert.rejects(
        vectors.search({ ...profile, model: 'old' }, testVector(), 6),
        { code: 'INVALID_EMBEDDING_PROFILE' },
      );
    },
  );
  await t.test('用途收紧、来源换版和当前持久依据校验', async () => {
    const value = await seed();
    const hit = (await vectors.search(profile, testVector(), 6))[0]!;
    assert.equal(
      (await vectors.citations([hit.chunk.id, hit.chunk.id], [hit.chunk.id], 6))
        .length,
      1,
    );
    await assert.rejects(vectors.citations([hit.chunk.id], [], 6), {
      code: 'CITATION_UNAVAILABLE',
    });
    const next = structuredClone(value);
    next.version = 'v2';
    next.retrievalPolicy.purposes.remoteRerank.status = 'denied';
    await sources.import(next, 1);
    assert.deepEqual(await vectors.search(profile, testVector(), 6), []);
    await assert.rejects(vectors.citations([hit.chunk.id], [hit.chunk.id], 6), {
      code: 'CITATION_UNAVAILABLE',
    });
    await assert.rejects(
      vectors.commitWithCitations([], [], 6, async () =>
        assert.fail('不得提交'),
      ),
      { code: 'CITATION_UNAVAILABLE' },
    );
  });
  await t.test(
    '完整来源依赖缺失、支撑用途撤销、支撑换版均不可检索',
    async () => {
      const support = approvedKnowledge('support');
      const carrier = {
        ...approvedKnowledge('carrier'),
        dependencies: [
          {
            sourceId: support.sourceId,
            version: support.version,
            hash: manifestHash(support),
          },
        ],
      };
      await sources.import(carrier, 0);
      await assert.rejects(
        vectors.index(carrier.sourceId, manifestHash(carrier), profile, [
          testVector(),
        ]),
        { code: 'SOURCE_UNAVAILABLE' },
      );
      await sources.import(support, 0);
      await vectors.index(carrier.sourceId, manifestHash(carrier), profile, [
        testVector(),
      ]);
      assert.equal((await vectors.search(profile, testVector(), 6)).length, 1);
      await sources.import({ ...support, version: 'v2' }, 1);
      assert.deepEqual(await vectors.search(profile, testVector(), 6), []);
    },
  );
  await t.test(
    '独立持久配额同窗竞争与太平洋日预留，额度拒绝不部分消耗',
    async () => {
      const config = {
        project: 'quota-test',
        model: 'embedding-test',
        rpm: 1,
        tpm: 1000,
        rpd: 10,
      };
      const now = new Date('2026-12-08T01:00:00Z');
      const results = await Promise.allSettled([
        reserveKnowledgeQuota(db, config, 200, now),
        reserveKnowledgeQuota(db, config, 200, now),
      ]);
      assert.equal(
        results.filter((result) => result.status === 'fulfilled').length,
        1,
      );
      const rows = (
        await pool.query(
          "SELECT dimension,reserved FROM model_quota_buckets WHERE project='quota-test' ORDER BY dimension",
        )
      ).rows;
      assert.deepEqual(rows, [
        { dimension: 'rpd', reserved: 1 },
        { dimension: 'rpm', reserved: 1 },
        { dimension: 'tpm', reserved: 200 },
      ]);
      await reserveKnowledgeQuota(
        db,
        { ...config, model: 'rerank-test' },
        200,
        now,
      );
      assert.ok(embeddingProfileKey(profile));
    },
  );
});
