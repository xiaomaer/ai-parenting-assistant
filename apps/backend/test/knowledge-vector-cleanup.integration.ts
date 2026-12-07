import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { readDatabaseUrl } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { knowledgeChunkVectors as vectors } from '../src/db/schema.js';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { createFixtureVectorRepository } from '../src/knowledge/fixture-vector-repository.js';
import { lockKnowledgeMutation } from '../src/knowledge/vector-cleanup.js';
import {
  manifestHash,
  type KnowledgeManifest,
} from '../src/knowledge/manifest.js';
import { prepareKnowledgeChunks } from '../src/knowledge/chunks.js';
import { withFixturePolicy } from './helpers/knowledge-policy-fixture.js';

const fixture = JSON.parse(
  await readFile(
    new URL(
      '../../../tests/fixtures/knowledge-fictional.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const migrationsFolder = fileURLToPath(
  new URL('../src/db/migrations', import.meta.url),
);

test('T05 真实隔离库：撤下物理清理、并发隔离与恢复边界', async (t) => {
  const adminUrl = readDatabaseUrl({
    DATABASE_URL: process.env.TEST_DATABASE_URL,
  });
  assert.match(new URL(adminUrl).pathname, /_test$/);
  assert.ok(
    ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(adminUrl).hostname),
  );
  const admin = createDatabase(adminUrl);
  const names: string[] = [];
  const pools: ReturnType<typeof createDatabase>['pool'][] = [];
  const folder = await mkdtemp(join(tmpdir(), 'parenting-purge-'));
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('禁止外部模型或HTTP调用');
  });
  t.after(async () => {
    try {
      for (const pool of pools) await pool.end();
      for (const name of names)
        await admin.pool.query(`DROP DATABASE "${name}"`);
      assert.equal(
        (
          await admin.pool.query(
            'SELECT count(*) FROM pg_database WHERE datname=ANY($1::text[])',
            [names],
          )
        ).rows[0].count,
        '0',
      );
      assert.equal(fetch.mock.callCount(), 0);
    } finally {
      await admin.pool.end();
      await rm(folder, { recursive: true, force: true });
    }
  });

  const create = async (name: string) => {
    await admin.pool.query(`CREATE DATABASE "${name}"`);
    names.push(name);
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    const connection = createDatabase(url.toString());
    pools.push(connection.pool);
    return connection;
  };

  const { db, pool } = await create(
    `parenting_t05_${randomUUID().replaceAll('-', '')}_test`,
  );
  await migrate(db, { migrationsFolder });
  const sources = createKnowledgeRepository(db);
  const repository = createFixtureVectorRepository(db);

  const profile = (suffix: string) => ({
    provider: 'fixture',
    model: `fictional-purge-${suffix}`,
    dimensions: 3,
    documentTask: 'RETRIEVAL_DOCUMENT',
    queryTask: 'RETRIEVAL_QUERY',
    chunkingVersion: 'paragraph-v1',
  });

  const data = (suffix: string, change: Partial<KnowledgeManifest> = {}) => {
    const input = {
      ...structuredClone(fixture),
      sourceId: `T05-FIXTURE-purge-${suffix}`,
      ...change,
    };
    return withFixturePolicy(input, [{ ...input.age }]);
  };

  const index = (manifest: KnowledgeManifest, suffix: string) =>
    repository.index(
      manifest.sourceId,
      manifestHash(manifest),
      profile(suffix),
      [[1, 0, 0]],
    );

  const stored = (sourceId: string) =>
    db.select().from(vectors).where(eq(vectors.sourceId, sourceId));

  const reference = (manifest: KnowledgeManifest) => ({
    sourceId: manifest.sourceId,
    version: manifest.version,
    hash: manifestHash(manifest),
  });

  const ids = (manifest: KnowledgeManifest) =>
    prepareKnowledgeChunks(manifest).map((chunk) => chunk.id);

  await t.test(
    'T04无向量表旧库兼容，无隐式迁移，恢复入口仍受库名限制',
    async () => {
      const legacy = await create(
        `parenting_t05_legacy_${randomUUID().replaceAll('-', '')}_test`,
      );
      const oldFolder = join(folder, 'old');
      await mkdir(join(oldFolder, 'meta'), { recursive: true });
      const journal = JSON.parse(
        await readFile(join(migrationsFolder, 'meta/_journal.json'), 'utf8'),
      );
      journal.entries = journal.entries.filter(
        (entry: { idx: number }) => entry.idx < 6,
      );
      await writeFile(
        join(oldFolder, 'meta/_journal.json'),
        JSON.stringify(journal),
      );
      for (const entry of journal.entries)
        await writeFile(
          join(oldFolder, `${entry.tag}.sql`),
          await readFile(join(migrationsFolder, `${entry.tag}.sql`)),
        );
      await migrate(legacy.db, { migrationsFolder: oldFolder });
      const oldSources = createKnowledgeRepository(legacy.db);
      const input = data('legacy');
      await oldSources.import(input, 0);
      assert.equal(
        (await oldSources.withdraw(input.sourceId, 1, '虚构旧库撤下'))
          .deletedVectors,
        0,
      );
      assert.equal(
        (
          await legacy.pool.query(
            "SELECT to_regclass('public.knowledge_chunk_vectors') AS name",
          )
        ).rows[0].name,
        null,
      );
      await assert.rejects(
        createFixtureVectorRepository(legacy.db).reconcile(),
        { code: 'FIXTURE_DATABASE_REQUIRED' },
      );
    },
  );
  await t.test(
    '用途收紧及无可用片段时，reconcile清空回放向量并支持空表重试',
    async () => {
      const first = data('empty-recovery');
      await sources.import(first, 0);
      await index(first, 'empty-recovery');
      const oldRows = await stored(first.sourceId);
      const second = structuredClone(first);
      second.version = 'v2';
      second.retrievalPolicy.purposes.localRetrieval.status = 'unknown';
      await sources.import(second, 1);
      assert.deepEqual(await repository.reconcile(), {
        deletedVectors: 1,
        retainedVectors: 0,
      });
      await sources.withdraw(second.sourceId, 2, '虚构空集合恢复');
      await db.insert(vectors).values(oldRows);
      assert.deepEqual(await repository.reconcile(), {
        deletedVectors: 1,
        retainedVectors: 0,
      });
      assert.deepEqual(await repository.reconcile(), {
        deletedVectors: 0,
        retainedVectors: 0,
      });
    },
  );
  await t.test(
    '全部版本/profile物理删除，保留历史正文但旧重放不恢复，新批准须显式索引',
    async () => {
      const first = data('versions');
      first.permissions.retention = 'retain-history';
      await sources.import(first, 0);
      await index(first, 'versions-a');
      await index(first, 'versions-b');
      const second = { ...first, version: 'v2' };
      await sources.import(second, 1);
      await index(second, 'versions-a');
      const result = await sources.withdraw(
        first.sourceId,
        2,
        '虚构全部向量撤下',
      );
      assert.equal(result.deletedVectors, 3);
      assert.equal((await stored(first.sourceId)).length, 0);
      assert.equal(
        (
          await pool.query(
            'SELECT count(*) FROM knowledge_document_versions WHERE source_id=$1 AND original_text IS NOT NULL',
            [first.sourceId],
          )
        ).rows[0].count,
        '2',
      );
      assert.equal(
        (await sources.withdraw(first.sourceId, 2, '虚构全部向量撤下'))
          .deletedVectors,
        0,
      );
      await sources.import(first, 0);
      assert.equal((await sources.status(first.sourceId)).status, 'withdrawn');
      assert.equal((await stored(first.sourceId)).length, 0);
      const third = { ...first, version: 'v3' };
      await sources.import(third, 3);
      assert.deepEqual(
        await repository.search(profile('versions-a'), [1, 0, 0], null),
        [],
      );
      await index(third, 'versions-a');
      assert.equal(
        (await repository.search(profile('versions-a'), [1, 0, 0], null))[0]!
          .chunk.version,
        'v3',
      );
      await assert.rejects(repository.citations(ids(first), ids(first), null), {
        code: 'CITATION_UNAVAILABLE',
      });
    },
  );
  await t.test(
    '历史及传递承载版本删除，解除依赖的新版本与独立来源保持',
    async () => {
      const support = data('support');
      const carrier = data('carrier', { dependencies: [reference(support)] });
      const historical = data('historical', {
        dependencies: [reference(carrier)],
      });
      const currentCarrier = data('current-carrier', {
        dependencies: [reference(support)],
      });
      const grandchild = data('grandchild', {
        dependencies: [reference(currentCarrier)],
      });
      const independent = data('independent');
      for (const item of [
        support,
        carrier,
        historical,
        currentCarrier,
        grandchild,
        independent,
      ]) {
        await sources.import(item, 0);
        await index(item, 'graph');
      }
      const detached = { ...carrier, version: 'v2', dependencies: [] };
      await sources.import(detached, 1);
      await index(detached, 'graph');
      const before = await sources.status(carrier.sourceId);
      assert.equal(
        (await sources.withdraw(support.sourceId, 1, '虚构依赖撤下'))
          .deletedVectors,
        5,
      );
      for (const item of [support, historical, currentCarrier, grandchild])
        assert.equal((await stored(item.sourceId)).length, 0);
      const remaining = await stored(carrier.sourceId);
      assert.equal(remaining.length, 1);
      assert.equal(remaining[0]!.sourceVersion, 'v2');
      assert.equal((await stored(independent.sourceId)).length, 1);
      assert.deepEqual(await sources.status(carrier.sourceId), before);
      assert.equal(
        (await sources.status(currentCarrier.sourceId)).status,
        'active',
      );
      assert.ok(
        (
          await pool.query(
            'SELECT original_text FROM knowledge_document_versions WHERE source_id=$1',
            [currentCarrier.sourceId],
          )
        ).rows[0].original_text,
      );
    },
  );
  await t.test(
    '删除失败回滚撤下/正文/向量，修复后可按原revision重试',
    async () => {
      const input = data('failure');
      await sources.import(input, 0);
      await index(input, 'failure');
      await pool.query(
        "CREATE FUNCTION fixture_fail_vector_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fictional cleanup failure'; END $$",
      );
      await pool.query(
        "CREATE TRIGGER fixture_fail_vector_delete BEFORE DELETE ON knowledge_chunk_vectors FOR EACH ROW WHEN (OLD.source_id = 'T05-FIXTURE-purge-failure') EXECUTE FUNCTION fixture_fail_vector_delete()",
      );
      try {
        await assert.rejects(
          sources.withdraw(input.sourceId, 1, '虚构失败撤下'),
        );
        const status = await sources.status(input.sourceId);
        assert.equal(status.status, 'active');
        assert.equal(status.revision, 1);
        assert.equal((await stored(input.sourceId)).length, 1);
        assert.equal(
          (
            await pool.query(
              'SELECT original_text FROM knowledge_document_versions WHERE source_id=$1',
              [input.sourceId],
            )
          ).rows[0].original_text,
          input.originalText,
        );
      } finally {
        await pool.query(
          'DROP TRIGGER fixture_fail_vector_delete ON knowledge_chunk_vectors',
        );
        await pool.query('DROP FUNCTION fixture_fail_vector_delete()');
      }
      assert.equal(
        (await sources.withdraw(input.sourceId, 1, '虚构失败撤下'))
          .deletedVectors,
        1,
      );
      assert.equal((await stored(input.sourceId)).length, 0);
    },
  );
  await t.test(
    '旧向量回放不恢复来源，重复撤下与reconcile幂等清理并保留合法向量',
    async () => {
      const input = data('replay');
      const independent = data('replay-independent');
      for (const item of [input, independent]) {
        await sources.import(item, 0);
        await index(item, 'replay');
      }
      const oldRows = await stored(input.sourceId);
      await sources.withdraw(input.sourceId, 1, '虚构恢复边界');
      await db.insert(vectors).values(oldRows);
      await assert.rejects(
        sources.withdraw(input.sourceId, 0, '虚构恢复边界'),
        { code: 'REVISION_CONFLICT' },
      );
      assert.equal((await stored(input.sourceId)).length, 1);
      assert.equal(
        (await sources.withdraw(input.sourceId, 1, '虚构恢复边界'))
          .deletedVectors,
        1,
      );
      await db.insert(vectors).values(oldRows);
      assert.deepEqual(
        (await repository.search(profile('replay'), [1, 0, 0], null)).map(
          (hit) => hit.chunk.sourceId,
        ),
        [independent.sourceId],
      );
      await assert.rejects(repository.citations(ids(input), ids(input), null), {
        code: 'CITATION_UNAVAILABLE',
      });
      assert.ok((await repository.reconcile()).deletedVectors >= 1);
      assert.equal((await stored(input.sourceId)).length, 0);
      assert.equal((await stored(independent.sourceId)).length, 1);
      assert.equal((await sources.status(input.sourceId)).status, 'withdrawn');
      assert.equal((await repository.reconcile()).deletedVectors, 0);
    },
  );
  await t.test(
    '可观察锁等待：撤下先排队，迟到索引不得在清理后补写',
    async () => {
      const input = data('late');
      await sources.import(input, 0);
      await index(input, 'late');
      let release!: () => void;
      let entered!: () => void;
      const held = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const blocker = db.transaction(async (tx) => {
        await lockKnowledgeMutation(tx);
        entered();
        await gate;
      });
      const pending: Promise<unknown>[] = [];

      const waits = async (count: number) => {
        const end = Date.now() + 3000;
        while (Date.now() < end) {
          const row = (
            await pool.query(
              "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
            )
          ).rows[0];
          if (Number(row.count) >= count) return;
          await delay(10);
        }
        assert.fail('未观察到预期的知识维护锁等待');
      };

      await held;
      try {
        const withdrawing = sources.withdraw(input.sourceId, 1, '虚构并发撤下');
        pending.push(withdrawing);
        await waits(1);
        const indexing = assert.rejects(index(input, 'late'), {
          code: 'SOURCE_UNAVAILABLE',
        });
        pending.push(indexing);
        await waits(2);
        release();
        await Promise.all([blocker, ...pending]);
        assert.equal((await stored(input.sourceId)).length, 0);
      } finally {
        release();
        await Promise.allSettled([blocker, ...pending]);
      }
    },
  );
});
