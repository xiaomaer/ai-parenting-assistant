import { eq, sql } from 'drizzle-orm';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildApp } from '../src/app.js';
import { createAuth } from '../src/auth/auth.js';
import { readAuthConfig } from '../src/config.js';
import { initializeAccountRecovery } from '../src/data-deletions/account-recovery.js';
import {
  AccountRecoveryError,
  readAccountRecoveryJournal,
} from '../src/data-deletions/recovery-journal.js';
import {
  knowledgeChunks,
  knowledgeJobs,
  knowledgeOperations,
} from '../src/db/schema.js';
import {
  cancelIndex,
  createIndexWorker,
  enqueueIndex,
} from '../src/knowledge/admin/jobs.js';
import type { KnowledgeServices } from '../src/knowledge/clients.js';
import { manifestHash } from '../src/knowledge/manifest.js';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { readModelConfig } from '../src/models/config.js';
import {
  approvedKnowledge,
  createKnowledgeDatabase,
  testVector,
} from './helpers/knowledge-database.js';

test(
  '知识后台权限、预检、幂等导入、持久任务与正式检索闭环',
  { timeout: 60000 },
  async (t) => {
    const { db, pool, cleanup } = await createKnowledgeDatabase(t);
    const storage = await mkdtemp(join(tmpdir(), 'parenting-admin-recovery-'));
    t.after(() => rm(storage, { recursive: true, force: true }));
    const journal = readAccountRecoveryJournal({
      ACCOUNT_RECOVERY_JOURNAL: join(storage, 'journal'),
      ACCOUNT_RECOVERY_KEY: randomBytes(32).toString('hex'),
    });
    assert.ok(journal);
    await initializeAccountRecovery(db, journal);
    let storageUnavailable = false;
    const accounts = new Set<string>();
    let embeddings = 0;
    const knowledge: KnowledgeServices = {
      minimumScore: 0.7,
      rerank: null,
      embed: async (input) => {
        embeddings++;
        const text = input;
        return text.includes('无关') ? testVector(0, 1) : testVector();
      },
    };
    const config = readAuthConfig({
      BETTER_AUTH_SECRET: 'knowledge-admin-fictional-secret-32-chars',
    });
    const app = buildApp(
      {},
      {
        db,
        auth: createAuth(db, config),
        config,
        accountRecovery: {
          ...journal,
          async write(state, create) {
            if (storageUnavailable)
              throw new AccountRecoveryError('虚构存储故障');
            await journal.write(state, create);
          },
        },
        models: {
          config: readModelConfig({ MODEL_MODE: 'disabled' }),
          knowledge,
        },
        knowledgeAdmin: { accounts, knowledge, autoStart: false },
      },
    );
    cleanup.push(() => app.close());
    const headers = {
      origin: config.baseURL,
      'content-type': 'application/json',
      'x-csrf-protection': '1',
    };
    const actor = {
      email: `admin-${randomUUID()}@example.invalid`,
      password: 'Fictional-password-2026',
      name: '虚构管理员',
    };
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/sign-up/email',
          headers,
          payload: actor,
        })
      ).statusCode,
      200,
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers,
      payload: actor,
    });
    assert.equal(login.statusCode, 200);
    const accountId = login.json().user.id as string;
    const cookies = login.headers['set-cookie'];
    const cookie = (Array.isArray(cookies) ? cookies : [cookies])
      .map((value) => String(value).split(';')[0])
      .join('; ');

    const call = (method: 'GET' | 'POST', path: string, payload?: object) =>
      app.inject({
        method,
        url: '/api/admin/knowledge' + path,
        headers: { ...headers, cookie },
        ...(payload !== undefined ? { payload } : {}),
      });

    const manifest = approvedKnowledge(
      'ADMIN-01',
      '项目自编虚构滚球卡，不是专业建议。',
      { minMonths: 24, maxMonths: 35 },
    );
    let report: {
      manifest: unknown;
      hash: string;
      expectedRevision: number;
      valid: boolean;
      readiness: { eligible: boolean };
    };
    await t.test('认证及写入保护', async () => {
      assert.equal(
        (
          await app.inject({
            method: 'GET',
            url: '/api/admin/knowledge/sources',
          })
        ).statusCode,
        401,
      );
      assert.equal((await call('GET', '/sources')).statusCode, 403);
      assert.equal((await call('GET', '/access')).json().allowed, false);
      accounts.add(accountId);
      assert.equal((await call('GET', '/access')).json().allowed, true);
      assert.equal(
        (
          await app.inject({
            method: 'POST',
            url: '/api/admin/knowledge/preflight',
            headers: {
              cookie,
              origin: config.baseURL,
              'content-type': 'application/json',
            },
            payload: { manifest },
          })
        ).statusCode,
        403,
      );
    });
    await t.test('预检不写入且错误可定位', async () => {
      const bad = await call('POST', '/preflight', { manifest: {} });
      assert.equal(bad.statusCode, 200);
      assert.equal(bad.json().valid, false);
      assert.ok(
        bad.json().issues.some((i: { path: string }) => i.path === 'sourceId'),
      );
      const result = await call('POST', '/preflight', { manifest });
      assert.equal(result.statusCode, 200);
      report = result.json();
      assert.equal(report.valid, true);
      assert.equal(report.readiness.eligible, false);
      assert.equal(
        (await pool.query('SELECT count(*) FROM knowledge_documents')).rows[0]
          .count,
        '0',
      );
    });
    await t.test('导入幂等与冲突、成功操作同事务记录', async () => {
      const imported = await call('POST', '/imports', {
        manifest: report.manifest,
        hash: report.hash,
        expectedRevision: report.expectedRevision,
      });
      assert.equal(imported.statusCode, 200, imported.body);
      assert.equal(
        (
          await call('POST', '/imports', {
            manifest: report.manifest,
            hash: report.hash,
            expectedRevision: 0,
          })
        ).json().duplicate,
        true,
      );
      const unchanged = await call('POST', '/preflight', { manifest });
      assert.deepEqual(unchanged.json().changes, []);
      const next = { ...manifest, version: 'v-next' };
      const changed = await call('POST', '/preflight', { manifest: next });
      assert.deepEqual(changed.json().changes, ['version']);
      const rollback = approvedKnowledge('ADMIN-ROLLBACK');
      await assert.rejects(() =>
        createKnowledgeRepository(db).import(rollback, 0, async () => {
          throw new Error('fictional audit failure');
        }),
      );
      assert.equal(
        (
          await pool.query(
            "SELECT count(*) FROM knowledge_documents WHERE source_id='ADMIN-ROLLBACK'",
          )
        ).rows[0].count,
        '0',
      );
      assert.equal(
        (
          await call('POST', '/imports', {
            manifest: next,
            hash: manifestHash(next),
            expectedRevision: 0,
          })
        ).statusCode,
        409,
      );
      assert.ok((await db.select().from(knowledgeOperations)).length >= 2);
    });
    await t.test(
      '同版本排队合并、索引原子完成及重复零额外向量请求',
      async () => {
        const first = await call('POST', '/index-jobs', {
          sourceId: manifest.sourceId,
          hash: manifestHash(manifest),
        });
        assert.equal(first.statusCode, 202, first.body);
        const duplicate = await call('POST', '/index-jobs', {
          sourceId: manifest.sourceId,
          hash: manifestHash(manifest),
        });
        assert.equal(duplicate.json().id, first.json().id);
        const worker = createIndexWorker(db, knowledge);
        await worker.tick();
        await worker.close();
        const [job] = await db
          .select()
          .from(knowledgeJobs)
          .where(eq(knowledgeJobs.id, first.json().id));
        assert.equal(job!.status, 'completed');
        assert.equal(embeddings, 1);
        await enqueueIndex(
          db,
          accountId,
          manifest.sourceId,
          manifestHash(manifest),
          'duplicate-index',
        );
        const again = createIndexWorker(db, knowledge);
        await again.tick();
        await again.close();
        assert.equal(embeddings, 1);
        assert.equal(
          (await call('GET', `/sources/${manifest.sourceId}`)).json().source
            .readiness.eligible,
          true,
        );
      },
    );
    await t.test('正式检索的年龄、未知年龄、无依据且不创建运行', async () => {
      const hit = await call('POST', '/retrieval-tests', {
        question: '虚构滚球',
        age: 30,
      });
      assert.equal(hit.statusCode, 200, hit.body);
      assert.equal(hit.json().cards.length, 1);
      assert.equal(hit.json().cards[0].score, 1);
      assert.equal(hit.json().scoreKind, 'similarity');
      for (const body of [
        { question: '虚构滚球', age: 8 },
        { question: '虚构滚球', age: null },
        { question: '无关内容', age: 30 },
      ]) {
        const result = await call('POST', '/retrieval-tests', body);
        assert.equal(result.statusCode, 200, result.body);
        assert.equal(result.json().cards.length, 0);
      }
      assert.equal(
        (await pool.query('SELECT count(*) FROM runs')).rows[0].count,
        '0',
      );
    });
    await t.test('长文提前解释完整卡限制、撤下复用清理', async () => {
      const long = approvedKnowledge(
        'ADMIN-LONG',
        '自编测试资料。'.repeat(220),
      );
      const checked = await call('POST', '/preflight', { manifest: long });
      assert.equal(checked.json().valid, true);
      assert.equal(checked.json().readiness.completeCard, false);
      const detail = await call('GET', `/sources/${manifest.sourceId}`);

      const withdraw = () =>
        call('POST', `/sources/${manifest.sourceId}/withdraw`, {
          expectedRevision: detail.json().source.revision,
          reason: '虚构验收撤下',
        });

      storageUnavailable = true;
      assert.equal((await withdraw()).statusCode, 503);
      assert.equal((await db.select().from(knowledgeChunks)).length, 1);
      storageUnavailable = false;
      const removed = await withdraw();
      assert.equal(removed.statusCode, 200, removed.body);
      assert.equal((await withdraw()).statusCode, 200);
      const [entry, ...rest] = (await journal.read()).completed;
      assert.ok(entry && 'kind' in entry && entry.kind === 'withdrawal');
      assert.equal(entry.sourceId, manifest.sourceId);
      assert.deepEqual(rest, []);
      assert.equal((await db.select().from(knowledgeChunks)).length, 0);
      assert.equal(
        (await call('GET', `/sources/${manifest.sourceId}`)).json().source
          .readiness.eligible,
        false,
      );
    });
    await t.test(
      '管理员发布发现用途后普通账号可浏览，预检保留检索片段',
      async () => {
        const previousEmbeddings = embeddings;
        const repository = createKnowledgeRepository(db);
        const source = approvedKnowledge(
          'ADMIN-DISCOVERY',
          '仅供测试的图画书交流资料。',
          { minMonths: 24, maxMonths: 35 },
        );
        await repository.import(source, 0);
        const detail = (
          await call('GET', `/sources/${source.sourceId}`)
        ).json();
        const proposed = {
          ...detail.manifest,
          version: 'discovery-v2',
          discovery: {
            ...source.permissions.adaptation,
            status: 'allowed',
            categories: ['development'],
          },
        };
        const checked = (
          await call('POST', '/preflight', { manifest: proposed })
        ).json();
        assert.equal(checked.valid, true);
        assert.deepEqual(
          checked.manifest.retrievalPolicy,
          source.retrievalPolicy,
        );
        assert.deepEqual(checked.changes, ['version', 'discovery']);
        const publish = await call('POST', '/imports', {
          manifest: checked.manifest,
          hash: checked.hash,
          expectedRevision: checked.expectedRevision,
        });
        assert.equal(publish.statusCode, 200, publish.body);

        const member = {
          ...actor,
          email: `member-${randomUUID()}@example.invalid`,
        };
        const register = await app.inject({
          method: 'POST',
          url: '/api/auth/sign-up/email',
          headers,
          payload: member,
        });
        assert.equal(register.statusCode, 200, register.body);
        const memberLogin = await app.inject({
          method: 'POST',
          url: '/api/auth/sign-in/email',
          headers,
          payload: member,
        });
        assert.equal(memberLogin.statusCode, 200, memberLogin.body);
        const memberCookies = memberLogin.headers['set-cookie'];
        const memberCookie = (
          Array.isArray(memberCookies) ? memberCookies : [memberCookies]
        )
          .map((part) => String(part).split(';')[0])
          .join('; ');

        const findShared = () =>
          app.inject({
            url: '/api/discover?category=development&months=24',
            headers: { cookie: memberCookie },
          });

        const found = await findShared();
        assert.equal(found.statusCode, 200, found.body);
        assert.deepEqual(
          found
            .json()
            .items.map(
              ({
                sourceId,
                version,
                text,
              }: {
                sourceId: string;
                version: string;
                text: string;
              }) => [sourceId, version, text],
            ),
          [[source.sourceId, proposed.version, source.originalText]],
        );

        const unset: Record<string, unknown> = {
          ...proposed,
          version: 'discovery-v3',
        };
        delete unset.discovery;
        const removed = (
          await call('POST', '/preflight', { manifest: unset })
        ).json();
        assert.equal(removed.valid, true);
        assert.deepEqual(removed.changes, ['version', 'discovery']);
        assert.equal(
          (
            await call('POST', '/imports', {
              manifest: removed.manifest,
              hash: removed.hash,
              expectedRevision: checked.expectedRevision,
            })
          ).statusCode,
          409,
        );
        const cleared = await call('POST', '/imports', {
          manifest: removed.manifest,
          hash: removed.hash,
          expectedRevision: removed.expectedRevision,
        });
        assert.equal(cleared.statusCode, 200, cleared.body);
        assert.deepEqual((await findShared()).json().items, []);
        assert.equal(embeddings, previousEmbeddings);
      },
    );
  },
);

test(
  '取消、换版与失去租约的迟到索引不能写入',
  { timeout: 60000 },
  async (t) => {
    const { db } = await createKnowledgeDatabase(t);
    for (const scenario of [
      'cancel',
      'version',
      'lease',
      'withdraw',
    ] as const) {
      await t.test(scenario, async () => {
        const manifest = approvedKnowledge('FENCE-' + scenario);
        const repo = createKnowledgeRepository(db);
        await repo.import(manifest, 0);
        let release!: () => void;
        let started!: () => void;
        const waiting = new Promise<void>((resolve) => {
          release = resolve;
        });
        const entered = new Promise<void>((resolve) => {
          started = resolve;
        });
        t.after(() => release());
        const service: KnowledgeServices = {
          minimumScore: 0.7,
          rerank: null,
          embed: async () => {
            started();
            await waiting;
            return testVector();
          },
        };
        const job = await enqueueIndex(
          db,
          'fictional-account',
          manifest.sourceId,
          manifestHash(manifest),
          'fence',
        );
        const worker = createIndexWorker(db, service);
        const execution = worker.tick();
        await entered;
        if (scenario === 'cancel')
          await cancelIndex(db, job.id, 'fictional-account', 'cancel');
        if (scenario === 'withdraw')
          await repo.withdraw(manifest.sourceId, 1, '虚构测试撤下');
        if (scenario === 'version')
          await repo.import({ ...manifest, version: 'v-next' }, 1);
        if (scenario === 'lease')
          await db
            .update(knowledgeJobs)
            .set({ leaseUntil: sql`now()-interval '1 minute'` })
            .where(eq(knowledgeJobs.id, job.id));
        release();
        await execution;
        await worker.close();
        assert.equal(
          (
            await db
              .select()
              .from(knowledgeChunks)
              .where(eq(knowledgeChunks.sourceId, manifest.sourceId))
          ).length,
          0,
        );
        const [current] = await db
          .select()
          .from(knowledgeJobs)
          .where(eq(knowledgeJobs.id, job.id));
        assert.notEqual(current!.status, 'completed');
        if (scenario === 'lease') {
          const recovery = createIndexWorker(db, service);
          await recovery.tick();
          await recovery.close();
          const [recovered] = await db
            .select()
            .from(knowledgeJobs)
            .where(eq(knowledgeJobs.id, job.id));
          assert.equal(recovered!.status, 'interrupted');
        }
      });
    }
  },
);

test(
  '索引失败不会自动重试，显式重试产生新任务并保留旧结果',
  { timeout: 30000 },
  async (t) => {
    const { db } = await createKnowledgeDatabase(t);
    const manifest = approvedKnowledge('RETRY-SELF-AUTHORED');
    await createKnowledgeRepository(db).import(manifest, 0);
    let attempts = 0;
    let fail = true;
    const service: KnowledgeServices = {
      minimumScore: 0.7,
      rerank: null,
      embed: async () => {
        attempts++;
        if (fail) throw new Error('fictional private upstream body');
        return testVector();
      },
    };
    const first = await enqueueIndex(
      db,
      'test-account',
      manifest.sourceId,
      manifestHash(manifest),
      'first',
    );
    const worker = createIndexWorker(db, service);
    try {
      await worker.tick();
      await worker.tick();
      assert.equal(attempts, 1);
      const [failed] = await db
        .select()
        .from(knowledgeJobs)
        .where(eq(knowledgeJobs.id, first.id));
      assert.equal(failed!.status, 'failed');
      assert.equal(failed!.errorCode, 'INDEX_UPSTREAM_FAILED');
      assert.equal((await db.select().from(knowledgeChunks)).length, 0);
      fail = false;
      const retry = await enqueueIndex(
        db,
        'test-account',
        manifest.sourceId,
        manifestHash(manifest),
        'retry',
      );
      assert.notEqual(retry.id, first.id);
      await worker.tick();
      assert.equal(attempts, 2);
      const [done] = await db
        .select()
        .from(knowledgeJobs)
        .where(eq(knowledgeJobs.id, retry.id));
      assert.equal(done!.status, 'completed');
      const records = await db.select().from(knowledgeOperations);
      assert.equal(
        JSON.stringify(records).includes('fictional private upstream body'),
        false,
      );
    } finally {
      await worker.close();
    }
  },
);
