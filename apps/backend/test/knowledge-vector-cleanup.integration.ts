import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { prepareKnowledgeChunks } from '../src/knowledge/chunks.js';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { createVectorRepository } from '../src/knowledge/vector-repository.js';
import {
  embeddingProfileKey,
  knowledgeEmbeddingProfile as profile,
} from '../src/knowledge/embedding-profile.js';
import { manifestHash } from '../src/knowledge/manifest.js';
import { lockKnowledgeMutation } from '../src/knowledge/vector-cleanup.js';
import {
  createKnowledgeDatabase,
  approvedKnowledge,
  resetKnowledge,
  testVector,
} from './helpers/knowledge-database.js';

test('当前持久片段与向量：撤下清理、回滚、恢复核对及锁竞争', async (t) => {
  const { db, pool } = await createKnowledgeDatabase(t);
  const sources = createKnowledgeRepository(db);
  const vectors = createVectorRepository(db);
  t.beforeEach(() => resetKnowledge(pool));

  const seed = async (id: string) => {
    const value = approvedKnowledge(id);
    await sources.import(value, 0);
    await vectors.index(id, manifestHash(value), profile, [testVector()]);
    return value;
  };

  await t.test('来源多版本及传递依赖清理，独立来源保持', async () => {
    const support = await seed('support');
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
    await vectors.index(carrier.sourceId, manifestHash(carrier), profile, [
      testVector(),
    ]);
    await sources.import({ ...support, version: 'v2' }, 1);
    await vectors.index(
      support.sourceId,
      manifestHash({ ...support, version: 'v2' }),
      profile,
      [testVector()],
    );
    await seed('independent');
    const result = await sources.withdraw('support', 2, '虚构撤下');
    assert.equal(result.deletedVectors, 3);
    assert.deepEqual(
      (await pool.query('SELECT source_id FROM knowledge_chunks')).rows,
      [{ source_id: 'independent' }],
    );
    assert.equal((await sources.status('carrier')).status, 'active');
  });
  await t.test('清理失败来源状态和所有派生数据共同回滚', async () => {
    await seed('rollback');
    await pool.query(
      "CREATE FUNCTION fail_purge() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fictional failure'; END $$",
    );
    await pool.query(
      'CREATE TRIGGER fail_purge BEFORE DELETE ON knowledge_chunks FOR EACH ROW EXECUTE FUNCTION fail_purge()',
    );
    try {
      await assert.rejects(sources.withdraw('rollback', 1, '虚构撤下'));
    } finally {
      await pool.query('DROP TRIGGER fail_purge ON knowledge_chunks');
      await pool.query('DROP FUNCTION fail_purge()');
    }
    assert.equal((await sources.status('rollback')).status, 'active');
    assert.equal(
      (
        await pool.query(
          'SELECT count(*)::int AS n FROM knowledge_chunk_vectors',
        )
      ).rows[0].n,
      1,
    );
  });
  await t.test(
    '重复撤下和旧版本重放不可恢复，当前新版本显式索引才可检索',
    async () => {
      const value = await seed('retry');
      await sources.withdraw('retry', 1, '虚构撤下');
      await sources.withdraw('retry', 1, '虚构撤下');
      await sources.import(value, 0);
      assert.deepEqual(await vectors.search(profile, testVector(), 6), []);
      const next = { ...value, version: 'v2' };
      await sources.import(next, 2);
      assert.deepEqual(await vectors.search(profile, testVector(), 6), []);
      await vectors.index(next.sourceId, manifestHash(next), profile, [
        testVector(),
      ]);
      assert.equal((await vectors.search(profile, testVector(), 6)).length, 1);
    },
  );
  await t.test(
    '恢复核对移除失效片段与无片段的孤立向量，幂等保留合法索引',
    async () => {
      await seed('valid');
      await seed('stale');
      await pool.query(
        "UPDATE knowledge_documents SET status='withdrawn',current_version=NULL,withdrawn_at=now(),withdrawal_reason='虚构恢复状态' WHERE source_id='stale'",
      );
      assert.deepEqual(await vectors.reconcile(), {
        deletedVectors: 1,
        retainedVectors: 1,
      });
      assert.deepEqual(await vectors.reconcile(), {
        deletedVectors: 0,
        retainedVectors: 1,
      });
      await pool.query('DELETE FROM knowledge_chunks');
      assert.deepEqual(await vectors.reconcile(), {
        deletedVectors: 1,
        retainedVectors: 0,
      });
    },
  );
  await t.test('等待维护锁的迟到索引在撤下提交后拒绝', async () => {
    const value = await seed('race');
    let release!: () => void;
    let locked!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const maintenance = db.transaction(async (tx) => {
      await lockKnowledgeMutation(tx);
      locked();
      await barrier;
      await tx.execute(
        (await import('drizzle-orm'))
          .sql`UPDATE knowledge_documents SET status='withdrawn',current_version=NULL,withdrawn_at=now(),withdrawal_reason='虚构竞争撤下' WHERE source_id=${value.sourceId}`,
      );
    });
    await ready;
    const late = vectors.index(value.sourceId, manifestHash(value), profile, [
      testVector(),
    ]);
    const checked = assert.rejects(late, { code: 'SOURCE_UNAVAILABLE' });
    release();
    await maintenance;
    await checked;
    assert.deepEqual(await vectors.search(profile, testVector(), 6), []);
  });
  await t.test('当前schema缺表明确失败，不再跳过撤下清理', async () => {
    await seed('schema');
    await pool.query(
      'ALTER TABLE knowledge_chunks RENAME TO unavailable_chunks',
    );
    try {
      await assert.rejects(sources.withdraw('schema', 1, '虚构撤下'));
    } finally {
      await pool.query(
        'ALTER TABLE unavailable_chunks RENAME TO knowledge_chunks',
      );
    }
    assert.equal((await sources.status('schema')).status, 'active');
  });
  await t.test('旧profile与来源哈希错配向量清理，合法片段保持', async () => {
    const valid = prepareKnowledgeChunks(await seed('valid'))[0]!;
    const mismatch = prepareKnowledgeChunks(await seed('mismatch'))[0]!;
    const oldProfile = { ...profile, model: 'fictional-old-model' };
    const oldKey = createHash('sha256')
      .update(JSON.stringify(oldProfile))
      .digest('hex');
    await pool.query(
      'INSERT INTO knowledge_vector_profiles(key,dimensions,profile) VALUES($1,768,$2)',
      [oldKey, oldProfile],
    );
    await pool.query(
      'INSERT INTO knowledge_chunk_vectors SELECT $1,chunk_id,source_id,source_version,source_hash,dimensions,embedding FROM knowledge_chunk_vectors WHERE chunk_id=$2',
      [oldKey, valid.id],
    );
    await pool.query(
      'UPDATE knowledge_chunk_vectors SET source_hash=$1 WHERE chunk_id=$2',
      ['0'.repeat(64), mismatch.id],
    );
    assert.deepEqual(
      (await vectors.search(profile, testVector(), 6)).map(
        (row) => row.chunk.id,
      ),
      [valid.id],
    );
    assert.deepEqual(await vectors.reconcile(), {
      deletedVectors: 2,
      retainedVectors: 1,
    });
    assert.equal(
      (await vectors.citations([mismatch.id], [mismatch.id], 6)).length,
      1,
    );
    assert.deepEqual(await vectors.reconcile(), {
      deletedVectors: 0,
      retainedVectors: 1,
    });
  });
  await t.test(
    '伪造候选不能挤占limit，批准ID下替换正文拒绝并清理',
    async () => {
      const target = prepareKnowledgeChunks(await seed('target'))[0]!;
      const independent = prepareKnowledgeChunks(await seed('independent'))[0]!;
      await pool.query(
        'UPDATE knowledge_chunk_vectors SET embedding=$1::vector',
        [JSON.stringify(testVector(0, 1))],
      );
      const fakeIds: string[] = [];
      for (let ordinal = 1; ordinal <= 25; ordinal++) {
        const fake = {
          ...target,
          ordinal,
          id: createHash('sha256').update(`fictional-${ordinal}`).digest('hex'),
          text: `自编未批准片段${ordinal}`,
        };
        fakeIds.push(fake.id);
        await pool.query(
          'INSERT INTO knowledge_chunks SELECT $1,source_id,source_version,source_hash,min_months,max_months,$2 FROM knowledge_chunks WHERE id=$3',
          [fake.id, fake, target.id],
        );
        await pool.query(
          'INSERT INTO knowledge_chunk_vectors SELECT profile_key,$1,source_id,source_version,source_hash,dimensions,$2::vector FROM knowledge_chunk_vectors WHERE chunk_id=$3',
          [fake.id, JSON.stringify(testVector()), target.id],
        );
      }
      const first = await vectors.search(profile, testVector(), 6, 1);
      assert.equal(first.length, 1);
      assert.equal(first[0]!.chunk.id, [target.id, independent.id].sort()[0]);
      await assert.rejects(vectors.citations([fakeIds[0]], [fakeIds[0]], 6), {
        code: 'CITATION_UNAVAILABLE',
      });
      await pool.query('UPDATE knowledge_chunks SET chunk=$1 WHERE id=$2', [
        { ...target, text: '自编未批准的替换正文' },
        target.id,
      ]);
      let committed = false;
      await assert.rejects(
        vectors.commitWithCitations([target.id], [target.id], 6, async () => {
          committed = true;
        }),
        { code: 'CITATION_UNAVAILABLE' },
      );
      assert.equal(committed, false);
      assert.deepEqual(
        (await vectors.search(profile, testVector(), 6, 1)).map(
          (row) => row.chunk.id,
        ),
        [independent.id],
      );
      assert.deepEqual(await vectors.reconcile(), {
        deletedVectors: 26,
        retainedVectors: 1,
      });
      assert.deepEqual(await vectors.reconcile(), {
        deletedVectors: 0,
        retainedVectors: 1,
      });
    },
  );
  await t.test('profile键相同但存储元数据不兼容时过滤并清理向量', async () => {
    const chunk = prepareKnowledgeChunks(await seed('profile-metadata'))[0]!;
    await pool.query(
      'UPDATE knowledge_vector_profiles SET profile=$1 WHERE key=$2',
      [
        { ...profile, model: 'fictional-wrong-model' },
        embeddingProfileKey(profile),
      ],
    );
    assert.deepEqual(await vectors.search(profile, testVector(), 6), []);
    assert.deepEqual(await vectors.reconcile(), {
      deletedVectors: 1,
      retainedVectors: 0,
    });
    assert.equal(
      (await vectors.citations([chunk.id], [chunk.id], 6)).length,
      1,
    );
    assert.equal(
      (
        await pool.query(
          'SELECT count(*)::int AS n FROM knowledge_vector_profiles',
        )
      ).rows[0].n,
      1,
    );
    assert.deepEqual(await vectors.reconcile(), {
      deletedVectors: 0,
      retainedVectors: 0,
    });
  });
  await t.test('年龄列放宽不得绕过批准片段年龄', async () => {
    const independent = prepareKnowledgeChunks(await seed('independent'))[0]!;
    const manifest = approvedKnowledge('narrow', undefined, {
      minMonths: 24,
      maxMonths: 36,
    });
    await sources.import(manifest, 0);
    await vectors.index(manifest.sourceId, manifestHash(manifest), profile, [
      testVector(),
    ]);
    const chunk = prepareKnowledgeChunks(manifest)[0]!;
    await pool.query(
      'UPDATE knowledge_chunks SET min_months=0,max_months=72 WHERE id=$1',
      [chunk.id],
    );
    assert.deepEqual(
      (await vectors.search(profile, testVector(), 6)).map(
        (row) => row.chunk.id,
      ),
      [independent.id],
    );
    await assert.rejects(vectors.citations([chunk.id], [chunk.id], 6), {
      code: 'CITATION_UNAVAILABLE',
    });
    assert.deepEqual(await vectors.reconcile(), {
      deletedVectors: 1,
      retainedVectors: 1,
    });
  });
  await t.test('支撑正文批准绑定损坏时，其承载资料也失效', async () => {
    const support = await seed('support');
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
    await vectors.index(carrier.sourceId, manifestHash(carrier), profile, [
      testVector(),
    ]);
    const independent = prepareKnowledgeChunks(await seed('independent'))[0]!;
    await pool.query(
      'UPDATE knowledge_document_versions SET original_text=$1 WHERE source_id=$2',
      ['自编未重新批准的替换支撑正文', support.sourceId],
    );
    assert.deepEqual(
      (await vectors.search(profile, testVector(), 6)).map(
        (row) => row.chunk.id,
      ),
      [independent.id],
    );
    const chunk = prepareKnowledgeChunks(carrier)[0]!;
    await assert.rejects(vectors.citations([chunk.id], [chunk.id], 6), {
      code: 'CITATION_UNAVAILABLE',
    });
    assert.deepEqual(await vectors.reconcile(), {
      deletedVectors: 2,
      retainedVectors: 1,
    });
  });
});
