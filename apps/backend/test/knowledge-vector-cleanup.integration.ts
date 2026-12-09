import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { createVectorRepository } from '../src/knowledge/vector-repository.js';
import { knowledgeEmbeddingProfile as profile } from '../src/knowledge/embedding-profile.js';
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
});
