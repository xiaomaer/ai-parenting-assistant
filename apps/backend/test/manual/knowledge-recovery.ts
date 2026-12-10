import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { todayInShanghai } from '@parenting/contracts';
import { prepareKnowledgeChunks } from '../../src/knowledge/chunks.js';
import {
  embeddingProfileKey,
  knowledgeEmbeddingProfile as profile,
} from '../../src/knowledge/embedding-profile.js';
import { completeShortCards } from '../../src/knowledge/excerpts.js';
import {
  manifestHash,
  type KnowledgeManifest,
} from '../../src/knowledge/manifest.js';
import { createKnowledgeRepository } from '../../src/knowledge/repository.js';
import { requiredKnowledgePurposes } from '../../src/knowledge/usage-policy.js';
import { createVectorRepository } from '../../src/knowledge/vector-repository.js';
import {
  approvedKnowledge,
  createKnowledgeDatabase,
  resetKnowledge,
  testVector,
} from '../helpers/knowledge-database.js';

// 手动验收保留规范断言的失败，不把当前实现的残留改成预期成功。
test('恢复核对9.1：查询过滤与物理清理独立验收', async (t) => {
  assert.equal(process.env.KNOWLEDGE_RECOVERY_EVAL, 'true');
  assert.equal(process.env.MODEL_MODE, 'disabled');
  assert.equal(process.env.KNOWLEDGE_ENABLED, 'false');
  const output = process.env.KNOWLEDGE_RECOVERY_OUTPUT;
  assert.ok(output, '必须显式指定验收证据输出路径');
  const originalFetch = globalThis.fetch;
  let httpAttempts = 0;
  globalThis.fetch = async () => {
    httpAttempts++;
    throw new Error('隔离恢复验收禁止HTTP请求');
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    assert.equal(httpAttempts, 0);
  });

  const { db, pool, url } = await createKnowledgeDatabase(t);
  const sources = createKnowledgeRepository(db);
  const vectors = createVectorRepository(db);
  const key = embeddingProfileKey(profile);

  const vectorKey = (id: string) => `${key}:${id}`;

  const sorted = (ids: string[]) => [...ids].sort();

  const digest = (value: string) =>
    createHash('sha256').update(value).digest('hex');

  const scriptHash = digest(await readFile(new URL(import.meta.url), 'utf8'));
  type Result = {
    id: string;
    name: string;
    status: string;
    expected?: object;
    observed?: object;
    violations: string[];
    errorCode?: string;
  };
  const results: Result[] = [];

  const save = async () => {
    await writeFile(
      output,
      `${JSON.stringify(
        {
          date: todayInShanghai(),
          scope: '任务9.1；实际PostgreSQL/pgvector；纯虚构资料及确定性测试向量',
          script: 'apps/backend/test/manual/knowledge-recovery.ts',
          scriptHash,
          database: url.pathname.slice(1),
          databaseCleanup: '待测试退出后的独立目录查询确认',
          boundary:
            '仅仓储、引用及完整短卡资格函数；不代表HTTP发布、真实语义、日常库恢复或完整D09/T21通过',
          expectations:
            '执行前固定：清理不兼容profile及非批准片段；保留合法索引；用途按所需集合过滤；失败回滚；重复核对无变化',
          httpAttempts,
          summary: {
            executed: results.length,
            passed: results.filter((r) => r.status === 'passed').length,
            contractFailed: results.filter(
              (r) => r.status === 'contract_failed',
            ).length,
            executionFailed: results.filter(
              (r) => r.status === 'execution_failed',
            ).length,
          },
          results,
        },
        null,
        2,
      )}\n`,
    );
  };

  const seed = async (manifest: KnowledgeManifest) => {
    await sources.import(manifest, 0);
    const chunks = prepareKnowledgeChunks(manifest);
    assert.equal(chunks.length, 1);
    await vectors.index(manifest.sourceId, manifestHash(manifest), profile, [
      testVector(),
    ]);
    return chunks[0]!;
  };

  const snapshot = async () => ({
    vectors: (
      await pool.query(
        'SELECT profile_key,chunk_id,source_id,source_version,source_hash,dimensions,md5(embedding::text) AS embedding_hash FROM knowledge_chunk_vectors ORDER BY profile_key,chunk_id',
      )
    ).rows,
    chunks: (
      await pool.query(
        'SELECT id,source_id,source_version,source_hash,min_months,max_months,md5(chunk::text) AS payload_hash FROM knowledge_chunks ORDER BY id',
      )
    ).rows,
    profiles: (
      await pool.query(
        'SELECT key,dimensions,profile FROM knowledge_vector_profiles ORDER BY key',
      )
    ).rows,
  });

  const probe = async (ids: string[], rerank: boolean) => {
    const purposes = requiredKnowledgePurposes(rerank);
    const matches = await vectors.search(
      profile,
      testVector(),
      6,
      20,
      purposes,
    );
    const accepted: string[] = [];
    for (const id of ids) {
      try {
        await vectors.citations([id], [id], 6, purposes);
        accepted.push(id);
      } catch (error) {
        if ((error as { code?: string }).code !== 'CITATION_UNAVAILABLE')
          throw error;
      }
    }
    const cards = await completeShortCards(
      db,
      matches.map(({ chunk }) => chunk),
    );
    return {
      searchIds: sorted(matches.map(({ chunk }) => chunk.id)),
      citationAcceptedIds: sorted(accepted),
      completeShortCardIds: sorted(cards.map((chunk) => chunk.id)),
    };
  };

  type Plan = {
    legalIds: string[];
    legalVectorKeys?: string[];
    queryIds?: string[];
    rerank?: boolean;
    rollback?: boolean;
    deniedWithRerank?: string[];
  };
  let caseNumber = 0;

  const run = async (name: string, prepare: () => Promise<Plan>) => {
    caseNumber++;
    await t.test(name, async () => {
      const result: Result = {
        id: `R${String(caseNumber).padStart(2, '0')}`,
        name,
        status: 'running',
        violations: [],
      };
      results.push(result);
      try {
        await resetKnowledge(pool);
        const control = await seed(approvedKnowledge('independent'));
        const plan = await prepare();
        const legalIds = sorted([control.id, ...plan.legalIds]);
        const legalVectors = sorted([
          vectorKey(control.id),
          ...(plan.legalVectorKeys ?? plan.legalIds.map(vectorKey)),
        ]);
        const queryIds = sorted([
          control.id,
          ...(plan.queryIds ?? plan.legalIds),
        ]);
        const before = await snapshot();
        const ids = sorted([
          ...new Set([
            ...before.chunks.map((row) => row.id as string),
            ...before.vectors.map((row) => row.chunk_id as string),
          ]),
        ]);
        const expectedQuery = {
          searchIds: queryIds,
          citationAcceptedIds: legalIds,
          completeShortCardIds: queryIds,
        };
        result.expected = {
          query: expectedQuery,
          vectorKeys: legalVectors,
          chunkIds: legalIds,
          rollbackUnchanged: plan.rollback ?? false,
        };
        // 先记录预期再查询、执行reconcile，不能根据观察结果修订预期。
        await save();
        const beforeQuery = await probe(ids, plan.rerank ?? false);

        const check = (label: string, actual: unknown, expected: unknown) => {
          if (!isDeepStrictEqual(actual, expected))
            result.violations.push(label);
        };

        let rollback: object | null = null;
        if (plan.rollback) {
          await pool.query(
            "CREATE FUNCTION fail_recovery() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fictional recovery failure'; END $$",
          );
          await pool.query(
            'CREATE TRIGGER fail_recovery BEFORE DELETE ON knowledge_chunks FOR EACH ROW EXECUTE FUNCTION fail_recovery()',
          );
          let rejected = false;
          try {
            await vectors.reconcile();
          } catch {
            rejected = true;
          } finally {
            await pool.query('DROP TRIGGER fail_recovery ON knowledge_chunks');
            await pool.query('DROP FUNCTION fail_recovery()');
          }
          const afterFailure = await snapshot();
          rollback = {
            rejected,
            unchanged: isDeepStrictEqual(afterFailure, before),
          };
          check('清理异常必须拒绝并完整回滚', rollback, {
            rejected: true,
            unchanged: true,
          });
        }
        const first = await vectors.reconcile();
        const after = await snapshot();
        const afterQuery = await probe(ids, plan.rerank ?? false);
        const second = await vectors.reconcile();
        const repeated = await snapshot();
        const withRerank = plan.deniedWithRerank
          ? await probe(ids, true)
          : null;
        result.observed = {
          before,
          beforeQuery,
          rollback,
          first,
          after,
          afterQuery,
          second,
          repeatedUnchanged: isDeepStrictEqual(after, repeated),
          withRerank,
        };
        for (const field of [
          'searchIds',
          'citationAcceptedIds',
          'completeShortCardIds',
        ] as const) {
          check(`核对前${field}`, beforeQuery[field], expectedQuery[field]);
          check(`核对后${field}`, afterQuery[field], expectedQuery[field]);
        }
        check(
          '物理向量集合',
          sorted(
            after.vectors.map((row) => `${row.profile_key}:${row.chunk_id}`),
          ),
          legalVectors,
        );
        check(
          '物理片段集合',
          sorted(after.chunks.map((row) => row.id)),
          legalIds,
        );
        check('首次清理计数', first, {
          deletedVectors: before.vectors.length - legalVectors.length,
          retainedVectors: legalVectors.length,
        });
        check('重复清理计数', second, {
          deletedVectors: 0,
          retainedVectors: legalVectors.length,
        });
        check('重复清理状态保持', repeated, after);
        check(
          '全部合法索引和正文指纹保持',
          {
            vectors: after.vectors.filter((row) =>
              legalVectors.includes(`${row.profile_key}:${row.chunk_id}`),
            ),
            chunks: after.chunks.filter((row) => legalIds.includes(row.id)),
          },
          {
            vectors: before.vectors.filter((row) =>
              legalVectors.includes(`${row.profile_key}:${row.chunk_id}`),
            ),
            chunks: before.chunks.filter((row) => legalIds.includes(row.id)),
          },
        );
        if (withRerank) {
          const allowed = legalIds.filter(
            (id) => !plan.deniedWithRerank!.includes(id),
          );
          check('可选重排用途过滤', withRerank, {
            searchIds: allowed,
            citationAcceptedIds: allowed,
            completeShortCardIds: allowed,
          });
        }
        result.status = result.violations.length ? 'contract_failed' : 'passed';
        assert.deepEqual(result.violations, [], name);
      } catch (error) {
        if (result.status !== 'contract_failed') {
          result.status = 'execution_failed';
          result.errorCode = (error as { code?: string }).code ?? 'UNKNOWN';
        }
        throw error;
      } finally {
        await save();
      }
    });
  };

  await run('合法索引保持及重复核对无变化', async () => {
    const chunk = await seed(approvedKnowledge('valid'));
    return { legalIds: [chunk.id] };
  });
  await run('不兼容profile过滤与物理清理分开记录', async () => {
    const chunk = await seed(approvedKnowledge('old-profile'));
    const oldProfile = { ...profile, model: 'fictional-old-model' };
    const oldKey = digest(JSON.stringify(oldProfile));
    await pool.query(
      'INSERT INTO knowledge_vector_profiles(key,dimensions,profile) VALUES($1,768,$2)',
      [oldKey, oldProfile],
    );
    await pool.query(
      'INSERT INTO knowledge_chunk_vectors SELECT $1,chunk_id,source_id,source_version,source_hash,dimensions,embedding FROM knowledge_chunk_vectors WHERE chunk_id=$2',
      [oldKey, chunk.id],
    );
    return { legalIds: [chunk.id] };
  });
  await run('合法来源身份下额外伪造片段不得保留或采纳', async () => {
    const chunk = await seed(approvedKnowledge('forged'));
    const text = '自编虚构但从未批准的额外片段。';
    const fake = { ...chunk, text, textHash: digest(text), ordinal: 1 };
    fake.id = digest(
      JSON.stringify([
        fake.chunkingVersion,
        fake.sourceId,
        fake.version,
        fake.sourceHash,
        fake.textField,
        fake.ordinal,
        fake.textHash,
      ]),
    );
    await pool.query(
      'INSERT INTO knowledge_chunks SELECT $1,source_id,source_version,source_hash,min_months,max_months,$2 FROM knowledge_chunks WHERE id=$3',
      [fake.id, fake, chunk.id],
    );
    await pool.query(
      'INSERT INTO knowledge_chunk_vectors SELECT profile_key,$1,source_id,source_version,source_hash,dimensions,embedding FROM knowledge_chunk_vectors WHERE chunk_id=$2',
      [fake.id, chunk.id],
    );
    return { legalIds: [chunk.id] };
  });
  await run('批准ID下正文被替换也不得视为批准片段', async () => {
    const chunk = await seed(approvedKnowledge('altered'));
    const text = '自编虚构但未批准的替换正文。';
    await pool.query('UPDATE knowledge_chunks SET chunk=$1 WHERE id=$2', [
      { ...chunk, text, textHash: digest(text) },
      chunk.id,
    ]);
    return { legalIds: [] };
  });
  for (const purpose of ['localRetrieval', 'remoteEmbedding'] as const) {
    await run(`${purpose}失效同时过滤并清理`, async () => {
      const chunk = await seed(approvedKnowledge(`denied-${purpose}`));
      await pool.query(
        'UPDATE knowledge_document_versions SET metadata=jsonb_set(metadata,$1,\'"denied"\') WHERE source_id=$2',
        [['retrievalPolicy', 'purposes', purpose, 'status'], chunk.sourceId],
      );
      return { legalIds: [] };
    });
  }
  await run('仅可选重排用途失效保留基础索引，四用途检索拒绝', async () => {
    const manifest = approvedKnowledge('rerank-denied');
    manifest.retrievalPolicy.purposes.remoteRerank.status = 'denied';
    const chunk = await seed(manifest);
    return { legalIds: [chunk.id], deniedWithRerank: [chunk.id] };
  });
  await run('依赖撤下过滤并清理依赖承载片段', async () => {
    const support = approvedKnowledge('support');
    await seed(support);
    await seed({
      ...approvedKnowledge('carrier'),
      dependencies: [
        {
          sourceId: support.sourceId,
          version: support.version,
          hash: manifestHash(support),
        },
      ],
    });
    await pool.query(
      "UPDATE knowledge_documents SET status='withdrawn',current_version=NULL,withdrawn_at=now(),withdrawal_reason='虚构恢复状态' WHERE source_id=$1",
      [support.sourceId],
    );
    return { legalIds: [] };
  });
  await run('新版本保持且旧版本与哈希残留清理', async () => {
    const original = approvedKnowledge('versioned');
    await seed(original);
    const next = {
      ...approvedKnowledge(
        original.sourceId,
        '自编虚构新版本，成人陪同并尊重停止意愿。',
      ),
      version: 'v2',
    };
    await sources.import(next, 1);
    await vectors.index(next.sourceId, manifestHash(next), profile, [
      testVector(),
    ]);
    return { legalIds: [prepareKnowledgeChunks(next)[0]!.id] };
  });
  await run('无持久片段的孤立向量清理', async () => {
    const chunk = await seed(approvedKnowledge('orphan'));
    await pool.query('DELETE FROM knowledge_chunks WHERE id=$1', [chunk.id]);
    return { legalIds: [] };
  });
  await run('向量先删后片段删除异常必须完整回滚，重试及幂等保持', async () => {
    await seed(approvedKnowledge('rollback'));
    await pool.query(
      "UPDATE knowledge_documents SET status='withdrawn',current_version=NULL,withdrawn_at=now(),withdrawal_reason='虚构回滚验收' WHERE source_id='rollback'",
    );
    return { legalIds: [], rollback: true };
  });
  await run('合法片段下来源哈希不匹配的向量必须单独清理', async () => {
    const chunk = await seed(approvedKnowledge('vector-hash-mismatch'));
    await pool.query(
      'UPDATE knowledge_chunk_vectors SET source_hash=$1 WHERE chunk_id=$2',
      [digest('fictional-stale-vector-source-hash'), chunk.id],
    );
    return { legalIds: [chunk.id], legalVectorKeys: [], queryIds: [] };
  });
});
