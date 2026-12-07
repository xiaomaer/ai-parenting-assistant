import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { and, eq } from 'drizzle-orm';
import { readDatabaseUrl } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { knowledgeChunkVectors as vectors } from '../src/db/schema.js';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { createFixtureVectorRepository } from '../src/knowledge/fixture-vector-repository.js';
import { manifestHash } from '../src/knowledge/manifest.js';
import { prepareKnowledgeChunks } from '../src/knowledge/chunks.js';
import { embeddingProfileKey } from '../src/knowledge/embedding-profile.js';
import { withFixturePolicy } from './helpers/knowledge-policy-fixture.js';
import { splitKnowledgeText } from '../src/knowledge/text-segments.js';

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
const profile = {
  provider: 'fixture',
  model: 'fictional-vectors-v1',
  dimensions: 3,
  documentTask: 'RETRIEVAL_DOCUMENT',
  queryTask: 'RETRIEVAL_QUERY',
  chunkingVersion: 'paragraph-v1',
};

test('T05 真实隔离 PostgreSQL / pgvector：存储、精确检索与引用', async (t) => {
  const adminUrl = readDatabaseUrl({
    DATABASE_URL: process.env.TEST_DATABASE_URL,
  });
  assert.match(
    new URL(adminUrl).pathname,
    /_test$/,
    '仅从专用测试库创建随机隔离库',
  );
  assert.ok(
    ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(adminUrl).hostname),
  );
  const admin = createDatabase(adminUrl);
  const names: string[] = [];
  const pools: ReturnType<typeof createDatabase>['pool'][] = [];
  const folder = await mkdtemp(join(tmpdir(), 'parenting-t05-vectors-'));
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('禁止模型或外部HTTP调用');
  });
  t.after(async () => {
    try {
      for (const pool of pools) await pool.end();
      for (const name of names)
        await admin.pool.query(`DROP DATABASE "${name}"`);
      const remaining = await admin.pool.query(
        'SELECT datname FROM pg_database WHERE datname = ANY($1::text[])',
        [names],
      );
      assert.equal(remaining.rowCount, 0);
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
  const sources = createKnowledgeRepository(db);
  const repository = createFixtureVectorRepository(db);

  const data = (suffix: string, change = {}) => {
    const input = {
      ...structuredClone(fixture),
      sourceId: `T05-FIXTURE-${suffix}`,
      ...change,
    };
    // 虚构回归明确将测试年龄逐片段写入；运行时不做来源年龄回退。
    return withFixturePolicy(
      input,
      splitKnowledgeText(input.chineseText ?? input.originalText).map(() => ({
        ...input.age,
      })),
    );
  };

  const ids = (manifest: typeof fixture) =>
    prepareKnowledgeChunks(manifest).map((chunk) => chunk.id);

  const model = (suffix: string) => ({
    ...profile,
    model: `fictional-${suffix}`,
  });

  await t.test('显式空库迁移、重复执行及真实vector扩展', async () => {
    await migrate(db, { migrationsFolder });
    await migrate(db, { migrationsFolder });
    assert.equal(
      (
        await pool.query(
          "SELECT count(*) FROM pg_extension WHERE extname='vector'",
        )
      ).rows[0].count,
      '1',
    );
    assert.equal(
      (await pool.query('SELECT count(*) FROM knowledge_chunk_vectors')).rows[0]
        .count,
      '0',
    );
  });
  await t.test('T04旧库升级保留业务记录，非严格T05库名入口拒绝', async () => {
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
    await legacy.pool.query(
      "INSERT INTO \"user\" (id,name,email) VALUES ('t05-old','虚构旧账号','t05-old@example.invalid')",
    );
    await legacy.pool.query(
      "INSERT INTO conversations (id,owner_id,subject_name,question,operation_id,request_hash) VALUES ('t05-chat','t05-old','虚构对象','虚构旧问题','t05-op','t05-hash')",
    );
    await migrate(legacy.db, { migrationsFolder });
    await migrate(legacy.db, { migrationsFolder });
    assert.equal(
      (
        await legacy.pool.query(
          "SELECT question FROM conversations WHERE id='t05-chat'",
        )
      ).rows[0].question,
      '虚构旧问题',
    );
    const guarded = createFixtureVectorRepository(legacy.db);
    await assert.rejects(guarded.index('none', '', profile, []), {
      code: 'FIXTURE_DATABASE_REQUIRED',
    });
    await assert.rejects(guarded.search(profile, [1, 0, 0], 6), {
      code: 'FIXTURE_DATABASE_REQUIRED',
    });
    await assert.rejects(guarded.citations([], [], null), {
      code: 'FIXTURE_DATABASE_REQUIRED',
    });
  });
  await t.test(
    '测试profile与来源边界，不扩大embedding denied许可',
    async () => {
      const nonFixture = {
        ...data('not-allowed'),
        sourceId: 'SRC-NOT-FIXTURE',
      };
      await sources.import(nonFixture, 0);
      await assert.rejects(
        repository.index(
          nonFixture.sourceId,
          manifestHash(nonFixture),
          profile,
          [[1, 0, 0]],
        ),
        { code: 'FIXTURE_SOURCE_REQUIRED' },
      );
      const wrongUrl = data('wrong-url', {
        url: 'https://example.org/fictional-only',
      });
      await sources.import(wrongUrl, 0);
      await assert.rejects(
        repository.index(wrongUrl.sourceId, manifestHash(wrongUrl), profile, [
          [1, 0, 0],
        ]),
        { code: 'FIXTURE_SOURCE_REQUIRED' },
      );
      await assert.rejects(
        repository.index('none', '', { ...profile, provider: 'google' }, []),
        { code: 'FIXTURE_PROFILE_REQUIRED' },
      );
      await assert.rejects(
        repository.search({ ...profile, provider: 'google' }, [1, 0, 0], 6),
        { code: 'FIXTURE_PROFILE_REQUIRED' },
      );
      assert.equal(fixture.permissions.embedding.status, 'denied');
    },
  );
  await t.test('整批索引、幂等重放、冲突回滚及错误向量不留半批', async () => {
    const manifest = data('atomic', {
      originalText: '第一段虚构。\n\n第二段虚构。',
    });
    await sources.import(manifest, 0);
    const p = model('atomic');
    const result = await repository.index(
      manifest.sourceId,
      manifestHash(manifest),
      p,
      [
        [1, 0, 0],
        [0, 1, 0],
      ],
    );
    assert.deepEqual(
      await repository.index(manifest.sourceId, manifestHash(manifest), p, [
        [1, 0, 0],
        [0, 1, 0],
      ]),
      result,
    );
    for (const batch of [
      [[1, 0, 0]],
      [
        [1, 0, 0],
        [1, 2],
      ],
      [
        [1, 0, 0],
        [0, 0, 0],
      ],
      [
        [1, 0, 0],
        [Infinity, 0, 0],
      ],
    ])
      await assert.rejects(
        repository.index(manifest.sourceId, manifestHash(manifest), p, batch),
      );
    await db
      .delete(vectors)
      .where(
        and(
          eq(vectors.profileKey, result.profileKey),
          eq(vectors.chunkId, result.chunkIds[0]!),
        ),
      );
    await assert.rejects(
      repository.index(manifest.sourceId, manifestHash(manifest), p, [
        [1, 0, 0],
        [0, 0, 1],
      ]),
      { code: 'VECTOR_CONFLICT' },
    );
    assert.equal(
      (
        await db
          .select()
          .from(vectors)
          .where(eq(vectors.profileKey, result.profileKey))
      ).length,
      1,
    );
    await repository.index(manifest.sourceId, manifestHash(manifest), p, [
      [1, 0, 0],
      [0, 1, 0],
    ]);
    assert.equal(
      (
        await db
          .select()
          .from(vectors)
          .where(eq(vectors.profileKey, result.profileKey))
      ).length,
      2,
    );
  });
  await t.test(
    '数据库约束拒绝维度不符、零向量、profile与来源悬空',
    async () => {
      const [row] = await db.select().from(vectors).limit(1);
      assert.ok(row);
      for (const change of [
        { chunkId: 'dimension-test', embedding: [1, 0] },
        { chunkId: 'zero-test', embedding: [0, 0, 0] },
        { chunkId: 'profile-test', dimensions: 4, embedding: [1, 0, 0, 0] },
        { chunkId: 'source-test', sourceVersion: 'missing' },
      ])
        await assert.rejects(db.insert(vectors).values({ ...row, ...change }));
    },
  );
  await t.test('精确余弦排序、稳定平局、限量与引用真实快照适配', async () => {
    const manifest = data('ranking', {
      originalText: '甲虚构段。\n\n乙虚构段。\n\n丙虚构段。\n\n丁虚构段。',
    });
    await sources.import(manifest, 0);
    const p = model('ranking');
    await repository.index(manifest.sourceId, manifestHash(manifest), p, [
      [1, 0, 0],
      [0, 1, 0],
      [-1, 0, 0],
      [1, 0, 0],
    ]);
    const matches = await repository.search(p, [1, 0, 0], 6, 20);
    const chunkIds = ids(manifest);
    assert.deepEqual(
      matches.map((match) => match.chunk.id),
      [...[chunkIds[0], chunkIds[3]].sort(), chunkIds[1], chunkIds[2]],
    );
    assert.deepEqual(
      matches.map((match) => match.distance),
      [0, 0, 1, 2],
    );
    assert.equal((await repository.search(p, [1, 0, 0], 6, 1)).length, 1);
    const offered = matches.map((match) => match.chunk.id);
    assert.deepEqual(
      await repository.citations(offered, offered, 6),
      matches.map((match) => match.chunk),
    );
    await assert.rejects(repository.citations([offered[0]], [], 6), {
      code: 'CITATION_UNAVAILABLE',
    });
    assert.deepEqual(
      await repository.search(model('not-indexed'), [1, 0, 0], 6),
      [],
    );
  });
  await t.test('不同模型与不同维度profile独立，不混用同一片段', async () => {
    const manifest = data('profiles');
    await sources.import(manifest, 0);
    const p3 = model('profiles-3');
    const p4 = { ...model('profiles-4'), dimensions: 4 };
    await repository.index(manifest.sourceId, manifestHash(manifest), p3, [
      [1, 0, 0],
    ]);
    await repository.index(manifest.sourceId, manifestHash(manifest), p4, [
      [0, 0, 1, 0],
    ]);
    assert.equal(
      (await repository.search(p3, [1, 0, 0], null))[0]!.distance,
      0,
    );
    assert.equal(
      (await repository.search(p4, [0, 0, 1, 0], null))[0]!.distance,
      0,
    );
    assert.deepEqual(
      await repository.search(
        { ...p3, model: 'fictional-other' },
        [1, 0, 0],
        null,
      ),
      [],
    );
  });
  await t.test('月龄端点、未知年龄、无命中与有界参数', async () => {
    const p = model('age');
    const precise = data('age-precise', {
      age: { minMonths: 12, maxMonths: 24 },
    });
    const general = data('age-general');
    for (const item of [precise, general]) {
      await sources.import(item, 0);
      await repository.index(item.sourceId, manifestHash(item), p, [[1, 0, 0]]);
    }
    for (const age of [12, 24])
      assert.equal((await repository.search(p, [1, 0, 0], age)).length, 2);
    for (const age of [11, 25, null])
      assert.deepEqual(
        (await repository.search(p, [1, 0, 0], age)).map(
          (match) => match.chunk.sourceId,
        ),
        [general.sourceId],
      );
    for (const age of [-1, 73, 1.5, '12', undefined])
      await assert.rejects(repository.search(p, [1, 0, 0], age), {
        code: 'INVALID_SEARCH',
      });
    for (const limit of [0, 21, 1.5])
      await assert.rejects(repository.search(p, [1, 0, 0], 12, limit), {
        code: 'INVALID_SEARCH',
      });
    await assert.rejects(repository.search(p, [1, 0], 12), {
      code: 'INVALID_EMBEDDING_VECTOR',
    });
  });
  await t.test('来源更新与撤下后新检索 / 引用排除旧向量', async () => {
    const p = model('version');
    const first = data('version');
    await sources.import(first, 0);
    await repository.index(first.sourceId, manifestHash(first), p, [[1, 0, 0]]);
    const second = withFixturePolicy(
      {
        ...first,
        version: 'v2',
        originalText: '第二版虚构文本。',
      },
      [{ minMonths: 0, maxMonths: 72 }],
    );
    await sources.import(second, 1);
    assert.deepEqual(await repository.search(p, [1, 0, 0], 6), []);
    await assert.rejects(
      repository.index(first.sourceId, manifestHash(first), p, [[1, 0, 0]]),
      { code: 'SOURCE_VERSION_CHANGED' },
    );
    await assert.rejects(repository.citations(ids(first), ids(first), 6), {
      code: 'CITATION_UNAVAILABLE',
    });
    await repository.index(second.sourceId, manifestHash(second), p, [
      [1, 0, 0],
    ]);
    assert.equal(
      (await repository.search(p, [1, 0, 0], 6))[0]!.chunk.version,
      'v2',
    );
    await sources.withdraw(second.sourceId, 2, '虚构撤下');
    assert.deepEqual(await repository.search(p, [1, 0, 0], 6), []);
    await assert.rejects(repository.citations(ids(second), ids(second), 6), {
      code: 'CITATION_UNAVAILABLE',
    });
    await assert.rejects(
      repository.index(second.sourceId, manifestHash(second), p, [[1, 0, 0]]),
      { code: 'SOURCE_UNAVAILABLE' },
    );
    assert.equal(
      (
        await db
          .select()
          .from(vectors)
          .where(eq(vectors.profileKey, embeddingProfileKey(p)))
      ).length,
      0,
    );
  });
  await t.test(
    '支撑撤下、旧版重放、支撑换版与显式承载重绑，独立来源保持',
    async () => {
      const p = model('dependency');
      const support = data('support');
      const carrier = data('carrier', {
        dependencies: [
          {
            sourceId: support.sourceId,
            version: support.version,
            hash: manifestHash(support),
          },
        ],
      });
      const independent = data('independent');
      for (const item of [support, carrier, independent])
        await sources.import(item, 0);
      for (const item of [carrier, independent])
        await repository.index(item.sourceId, manifestHash(item), p, [
          [1, 0, 0],
        ]);
      assert.equal((await repository.search(p, [1, 0, 0], null)).length, 2);
      await sources.withdraw(support.sourceId, 1, '虚构支撑撤下');
      await sources.withdraw(support.sourceId, 1, '虚构支撑撤下');
      await sources.import(support, 0);
      assert.deepEqual(
        (await repository.search(p, [1, 0, 0], null)).map(
          (match) => match.chunk.sourceId,
        ),
        [independent.sourceId],
      );
      await assert.rejects(
        repository.citations(ids(carrier), ids(carrier), null),
        { code: 'CITATION_UNAVAILABLE' },
      );
      const support2 = { ...support, version: 'v2' };
      await sources.import(support2, 2);
      assert.equal((await repository.search(p, [1, 0, 0], null)).length, 1);
      const carrier2 = {
        ...carrier,
        version: 'v2',
        dependencies: [
          {
            sourceId: support2.sourceId,
            version: support2.version,
            hash: manifestHash(support2),
          },
        ],
      };
      await sources.import(carrier2, 1);
      await repository.index(carrier2.sourceId, manifestHash(carrier2), p, [
        [1, 0, 0],
      ]);
      const matches = await repository.search(p, [1, 0, 0], null);
      assert.equal(matches.length, 2);
      assert.ok(
        matches.some((match) => match.chunk.sourceId === independent.sourceId),
      );
      assert.ok(
        matches.some(
          (match) =>
            match.chunk.sourceId === carrier2.sourceId &&
            match.chunk.version === 'v2',
        ),
      );
      await assert.rejects(
        repository.citations(ids(carrier), ids(carrier), null),
        { code: 'CITATION_UNAVAILABLE' },
      );
    },
  );
  await t.test(
    '缺失策略不放行，同来源精确片段年龄及换版后重新索引',
    async () => {
      const without = { ...data('policy-legacy'), retrievalPolicy: undefined };
      await sources.import(without, 0);
      await assert.rejects(
        repository.index(
          without.sourceId,
          manifestHash(without),
          model('policy-legacy'),
          [[1, 0, 0]],
        ),
        { code: 'KNOWLEDGE_USE_NOT_ALLOWED' },
      );
      assert.deepEqual(
        await repository.search(model('policy-legacy'), [1, 0, 0], null),
        [],
      );
      const precise = withFixturePolicy(
        data('policy-ages', {
          originalText: '六月龄虚构段。\n\n二十四月龄虚构段。\n\n全龄虚构段。',
        }),
        [
          { minMonths: 6, maxMonths: 6 },
          { minMonths: 24, maxMonths: 24 },
          { minMonths: 0, maxMonths: 72 },
        ],
      );
      await sources.import(precise, 0);
      assert.deepEqual(
        (await sources.status(precise.sourceId)).versions[0]!.retrievalPolicy,
        precise.retrievalPolicy,
      );
      const p = model('policy-ages');
      const values = [
        [1, 0, 0],
        [1, 0, 0],
        [1, 0, 0],
      ];
      await repository.index(
        precise.sourceId,
        manifestHash(precise),
        p,
        values,
      );
      for (const age of [6, 24])
        assert.equal((await repository.search(p, [1, 0, 0], age)).length, 2);
      const unknown = await repository.search(p, [1, 0, 0], null);
      assert.equal(unknown.length, 1);
      assert.equal(unknown[0]!.chunk.ordinal, 2);
      await assert.rejects(
        repository.citations([ids(precise)[0]], ids(precise), 24),
        { code: 'CITATION_UNAVAILABLE' },
      );
      const changed = structuredClone(precise);
      changed.version = 'v2';
      changed.retrievalPolicy.chunks[0]!.age = { minMonths: 7, maxMonths: 7 };
      await sources.import(changed, 1);
      assert.deepEqual(await repository.search(p, [1, 0, 0], 6), []);
      await assert.rejects(
        repository.citations(ids(precise), ids(precise), 6),
        { code: 'CITATION_UNAVAILABLE' },
      );
      await repository.index(
        changed.sourceId,
        manifestHash(changed),
        p,
        values,
      );
      assert.equal((await repository.search(p, [1, 0, 0], 6)).length, 1);
      assert.equal((await repository.search(p, [1, 0, 0], 7)).length, 2);
    },
  );
  await t.test('用途收紧、恢复与移除策略后旧向量及引用均不可绕过', async () => {
    const first = data('policy-purpose');
    const p = model('policy-purpose');
    await sources.import(first, 0);
    await repository.index(first.sourceId, manifestHash(first), p, [[1, 0, 0]]);
    const second = structuredClone(first);
    second.version = 'v2';
    second.retrievalPolicy.purposes.localRetrieval.status = 'unknown';
    await sources.import(second, 1);
    assert.deepEqual(await repository.search(p, [1, 0, 0], null), []);
    await assert.rejects(
      repository.index(second.sourceId, manifestHash(second), p, [[1, 0, 0]]),
      { code: 'KNOWLEDGE_USE_NOT_ALLOWED' },
    );
    await assert.rejects(repository.citations(ids(first), ids(first), null), {
      code: 'CITATION_UNAVAILABLE',
    });
    const third = structuredClone(second);
    third.version = 'v3';
    third.retrievalPolicy.purposes.localRetrieval.status = 'allowed';
    await sources.import(third, 2);
    await repository.index(third.sourceId, manifestHash(third), p, [[1, 0, 0]]);
    assert.equal((await repository.search(p, [1, 0, 0], null)).length, 1);
    const fourth = { ...third, version: 'v4', retrievalPolicy: undefined };
    await sources.import(fourth, 3);
    assert.deepEqual(await repository.search(p, [1, 0, 0], null), []);
    await assert.rejects(repository.citations(ids(third), ids(third), null), {
      code: 'CITATION_UNAVAILABLE',
    });
  });
  await t.test('T04仍有效但支撑用途拒绝时，承载索引与检索拒绝', async () => {
    const support = data('policy-support');
    support.retrievalPolicy.purposes.localRetrieval.status = 'denied';
    const carrier = data('policy-carrier', {
      dependencies: [
        {
          sourceId: support.sourceId,
          version: support.version,
          hash: manifestHash(support),
        },
      ],
    });
    const independent = data('policy-independent');
    for (const item of [support, carrier, independent])
      await sources.import(item, 0);
    assert.ok(
      (await sources.active()).some(
        (item) => item.sourceId === carrier.sourceId,
      ),
    );
    const p = model('policy-dependency');
    await assert.rejects(
      repository.index(carrier.sourceId, manifestHash(carrier), p, [[1, 0, 0]]),
      { code: 'KNOWLEDGE_USE_NOT_ALLOWED' },
    );
    await repository.index(independent.sourceId, manifestHash(independent), p, [
      [1, 0, 0],
    ]);
    assert.equal((await repository.search(p, [1, 0, 0], null)).length, 1);
    const support2 = structuredClone(support);
    support2.version = 'v2';
    support2.retrievalPolicy.purposes.localRetrieval.status = 'allowed';
    await sources.import(support2, 1);
    const carrier2 = {
      ...carrier,
      version: 'v2',
      dependencies: [
        {
          sourceId: support2.sourceId,
          version: support2.version,
          hash: manifestHash(support2),
        },
      ],
    };
    await sources.import(carrier2, 1);
    await repository.index(carrier2.sourceId, manifestHash(carrier2), p, [
      [1, 0, 0],
    ]);
    assert.equal((await repository.search(p, [1, 0, 0], null)).length, 2);
  });
});
