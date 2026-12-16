import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { todayInShanghai, type DataDeletionTarget } from '@parenting/contracts';
import { buildApp } from '../../src/app.js';
import { createAuth } from '../../src/auth/auth.js';
import { readAuthConfig, readDatabaseUrl } from '../../src/config.js';
import {
  initializeAccountRecovery,
  verifyAccountRecovery,
} from '../../src/data-deletions/account-recovery.js';
import { readAccountRecoveryJournal } from '../../src/data-deletions/recovery-journal.js';
import { replayDeletionsAndWithdrawals } from '../../src/data-deletions/replay-recovery.js';
import { dataDeletionRepository } from '../../src/data-deletions/repository.js';
import { createDatabase } from '../../src/db/client.js';
import { knowledgeEmbeddingProfile as profile } from '../../src/knowledge/embedding-profile.js';
import { manifestHash } from '../../src/knowledge/manifest.js';
import { createKnowledgeRepository } from '../../src/knowledge/repository.js';
import { createVectorRepository } from '../../src/knowledge/vector-repository.js';
import { readModelConfig } from '../../src/models/config.js';
import { createContextApp } from '../helpers/context-app.js';
import {
  approvedKnowledge,
  testVector,
} from '../helpers/knowledge-database.js';

const exec = promisify(execFile);
const origin = 'http://127.0.0.1:5173';
const headers = { origin, 'x-csrf-protection': '1' };
const password = 'Synthetic-password-2026';

function runPostgresTool(
  tool: 'pg_dump' | 'pg_restore',
  url: URL,
  args: string[],
) {
  assert.match(
    url.pathname,
    /^\/parenting_((rag|restore)_[a-f0-9]{32}_test|journal_[a-f0-9]{32}_recovery)$/,
  );
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  return exec(tool, ['--no-password', ...args], {
    timeout: 30_000,
    env: {
      PATH: process.env.PATH,
      PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
      PGPORT: url.port || '5432',
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGDATABASE: url.pathname.slice(1),
      PGCONNECT_TIMEOUT: '5',
    },
  });
}

test('T21 隔离演练：恢复注销前的备份并核对注销账号和独立账号', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('隔离演练禁止外部请求');
  });
  const source = await createContextApp(t, {
    config: readModelConfig({ MODEL_MODE: 'disabled' }),
    transport: fetch,
  });
  const owner = await source.actor();
  const other = await source.actor();
  const conversation = await source.conversation(owner);
  const otherConversation = await source.conversation(other);
  const directory = await mkdtemp(join(tmpdir(), 'parenting-recovery-'));
  const archive = join(directory, 'before-deletion.dump');
  const targetName = `parenting_restore_${randomUUID().replaceAll('-', '')}_test`;
  const targetUrl = new URL(source.url);
  targetUrl.pathname = `/${targetName}`;

  try {
    const dumpStart = performance.now();
    await runPostgresTool('pg_dump', source.url, [
      '--format=custom',
      '--file',
      archive,
    ]);
    const backupMs = Math.round(performance.now() - dumpStart);

    const preview = await source.call(
      owner,
      'POST',
      '/api/account-deletion/preview',
      {},
    );
    assert.equal(preview.statusCode, 200, preview.body);
    const { previewToken, receiptToken } = preview.json();
    const confirmation = await source.call(
      owner,
      'POST',
      '/api/account-deletion/confirm',
      {
        previewToken,
        receiptToken,
        password,
      },
    );
    assert.equal(confirmation.statusCode, 200, confirmation.body);
    assert.equal((await source.call(owner, 'GET', '/api/me')).statusCode, 401);
    const receipts = await source.pool.query(
      'select * from account_deletion_receipts',
    );
    assert.equal(receipts.rowCount, 1);
    assert.deepEqual(Object.keys(receipts.rows[0]).sort(), [
      'completed_at',
      'token_hash',
    ]);

    await source.pool.query(
      `CREATE DATABASE "${targetName}" TEMPLATE template0`,
    );
    const target = createDatabase(targetUrl.href);
    try {
      const empty = await target.pool.query(
        "select 1 from information_schema.tables where table_schema = 'public'",
      );
      assert.equal(empty.rowCount, 0);
      const restoreStart = performance.now();
      await runPostgresTool('pg_restore', targetUrl, [
        '--single-transaction',
        '--no-owner',
        '--no-privileges',
        '--dbname',
        targetName,
        archive,
      ]);
      const restoreMs = Math.round(performance.now() - restoreStart);

      const config = readAuthConfig({
        BETTER_AUTH_SECRET: 'synthetic-context-secret-at-least-32-characters',
        AUTH_BASE_URL: origin,
      });
      const app = buildApp(
        {},
        { db: target.db, auth: createAuth(target.db, config), config },
      );
      try {
        const ownerHeaders = { ...headers, cookie: owner.cookie };

        const me = () =>
          app.inject({ method: 'GET', url: '/api/me', headers: ownerHeaders });

        assert.equal((await me()).statusCode, 200);
        const restoredConversation = await app.inject({
          method: 'GET',
          url: `/api/conversations/${conversation}`,
          headers: ownerHeaders,
        });
        assert.equal(restoredConversation.statusCode, 200);
        assert.equal(
          (await target.pool.query('select 1 from account_deletion_receipts'))
            .rowCount,
          0,
        );

        await target.pool.query('DELETE FROM session');
        assert.equal((await me()).statusCode, 401);

        const login = () =>
          app.inject({
            method: 'POST',
            url: '/api/auth/sign-in/email',
            headers,
            payload: { email: owner.email, password },
          });

        assert.equal((await login()).statusCode, 200);

        // 演练从测试夹具取得真实目标；此处不从回执反推账号。
        const deletion = await target.pool.query(
          'DELETE FROM "user" WHERE id = $1',
          [owner.id],
        );
        assert.equal(deletion.rowCount, 1);
        assert.equal((await login()).statusCode, 401);

        const chats = await target.pool.query<{ id: string }>(
          'select id from conversations',
        );
        assert.deepEqual(
          chats.rows.map(({ id }) => id),
          [otherConversation],
        );

        const {
          rows: [vector],
        } = await target.pool.query(
          "select extversion, '[1,0]'::vector <=> '[1,0]'::vector as distance from pg_extension where extname = 'vector'",
        );
        assert.equal(vector?.distance, 0);
        assert.deepEqual(source.counts, { summaries: 0, answers: 0 });
        assert.equal(fetch.mock.callCount(), 0);
        t.diagnostic(
          JSON.stringify({ backupMs, restoreMs, pgvector: vector.extversion }),
        );
      } finally {
        await app.close();
      }
    } finally {
      try {
        await target.pool.end();
      } finally {
        await source.pool.query(`DROP DATABASE "${targetName}"`);
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('T21 原库销毁后从独立账号注销记录重放到旧备份', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('隔离演练禁止外部请求');
  });
  const directory = await mkdtemp(join(tmpdir(), 'parenting-account-replay-'));
  t.after(() => rm(directory, { recursive: true, force: true }));

  const archive = join(directory, 'old.dump');
  const journalEnv = {
    ACCOUNT_RECOVERY_JOURNAL: join(directory, 'independent-journal'),
    ACCOUNT_RECOVERY_KEY: randomBytes(32).toString('hex'),
  };
  const journal = readAccountRecoveryJournal(journalEnv);
  assert.ok(journal);

  let snapshot:
    | { sourceName: string; survivingChat: string; activeRun: string }
    | undefined;
  await t.test('生成已登记的备份并在源库注销账号', async (stage) => {
    const source = await createContextApp(stage, {
      accountRecovery: journal,
      transport: fetch,
    });
    await initializeAccountRecovery(source.db, journal);
    const owner = await source.actor();
    const other = await source.actor();
    const survivingChat = await source.conversation(other);
    await source.conversation(owner);
    const [old, active] = await source.seed(other, survivingChat, [
      '虚构旧历史',
      '虚构在途问题',
    ]);
    assert.ok(old && active);
    await source.pool.query(
      'update conversations set version = 3 where id = $1',
      [survivingChat],
    );
    await source.pool.query(
      'update runs set conversation_version = 3 where conversation_id = $1',
      [survivingChat],
    );
    await source.pool.query(
      "update runs set status = 'streaming' where id = $1",
      [active.id],
    );
    await source.pool.query(
      `insert into conversation_summaries (conversation_id, owner_id, mode, conversation_version,
        history_start_at, summary_revision, format_version, items, covered_through_at, covered_through_id, created_by_run_id)
       select id, owner_id, 'google', version, history_start_at, summary_revision,
        'user-excerpts-v1', $3, now(), $2, $2 from conversations where id = $1`,
      [
        survivingChat,
        old.id,
        JSON.stringify([
          { sourceRunId: old.id, kind: 'constraint', text: '虚构旧历史' },
        ]),
      ],
    );
    await runPostgresTool('pg_dump', source.url, [
      '--format=custom',
      '--file',
      archive,
    ]);
    const preview = await source.call(
      owner,
      'POST',
      '/api/account-deletion/preview',
      {},
    );
    assert.equal(preview.statusCode, 200);
    const { previewToken, receiptToken } = preview.json();
    const confirmed = await source.call(
      owner,
      'POST',
      '/api/account-deletion/confirm',
      { previewToken, receiptToken, password },
    );
    assert.equal(confirmed.statusCode, 200, confirmed.body);
    snapshot = {
      sourceName: source.url.pathname.slice(1),
      survivingChat,
      activeRun: active.id,
    };
  });
  assert.ok(snapshot);

  const adminUrl = new URL(
    readDatabaseUrl({ DATABASE_URL: process.env.TEST_DATABASE_URL }),
  );
  const admin = createDatabase(adminUrl.href);
  t.after(() => admin.pool.end());
  const discarded = await admin.pool.query(
    'select 1 from pg_database where datname = $1',
    [snapshot.sourceName],
  );
  assert.equal(discarded.rowCount, 0);

  const name = `parenting_journal_${randomUUID().replaceAll('-', '')}_recovery`;
  const targetUrl = new URL(adminUrl);
  targetUrl.pathname = `/${name}`;
  await admin.pool.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
  const target = createDatabase(targetUrl.href);
  try {
    await runPostgresTool('pg_restore', targetUrl, [
      '--single-transaction',
      '--no-owner',
      '--no-privileges',
      '--dbname',
      name,
      archive,
    ]);
    await assert.rejects(verifyAccountRecovery(target.db, journal), /尚未应用/);
    const cli = fileURLToPath(
      new URL('../../src/data-deletions/recovery-cli.ts', import.meta.url),
    );

    const replay = (liveUrl?: string) =>
      exec(process.execPath, ['--import', 'tsx', cli, 'replay', name], {
        timeout: 30000,
        env: {
          ...journalEnv,
          RECOVERY_DATABASE_URL: targetUrl.href,
          DATABASE_URL: liveUrl,
        },
      });

    await assert.rejects(replay(targetUrl.href), /独立的本机恢复库/);
    await target.pool.query(
      'alter table conversations add constraint synthetic_replay_failure check (version <= 3)',
    );
    await assert.rejects(replay(), /账号恢复操作失败/);
    assert.equal((await target.pool.query('select 1 from "user"')).rowCount, 2);
    assert.equal(
      (await target.pool.query('select 1 from session')).rowCount,
      2,
    );
    await target.pool.query(
      'alter table conversations drop constraint synthetic_replay_failure',
    );

    const result = await replay();
    assert.deepEqual(JSON.parse(result.stdout), {
      checkedDeletions: 1,
      deletedAccounts: 1,
      checkedObjectDeletions: 0,
      deletedObjects: 0,
      checkedWithdrawals: 0,
      withdrawnSources: 0,
    });
    await verifyAccountRecovery(target.db, journal);
    assert.equal(
      (await target.pool.query('select 1 from session')).rowCount,
      0,
    );
    assert.equal(
      (await target.pool.query('select 1 from conversation_summaries'))
        .rowCount,
      0,
    );
    assert.equal((await target.pool.query('select 1 from "user"')).rowCount, 1);
    const { rows: chats } = await target.pool.query(
      'select id, version, deletion_reset_version from conversations',
    );
    assert.deepEqual(chats, [
      { id: snapshot.survivingChat, version: 4, deletion_reset_version: 4 },
    ]);
    const { rows: interruptions } = await target.pool.query(
      'select status, reason, result from runs where id = $1',
      [snapshot.activeRun],
    );
    assert.deepEqual(interruptions, [
      { status: 'failed', reason: 'INTERRUPTED', result: null },
    ]);
    assert.equal(
      (
        await target.pool.query(
          'select 1 from runs r join conversations c on c.id = r.conversation_id where r.created_at >= c.history_start_at',
        )
      ).rowCount,
      0,
    );
    assert.deepEqual(JSON.parse((await replay()).stdout), {
      checkedDeletions: 0,
      deletedAccounts: 0,
      checkedObjectDeletions: 0,
      deletedObjects: 0,
      checkedWithdrawals: 0,
      withdrawnSources: 0,
    });
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    try {
      await target.pool.end();
    } finally {
      await admin.pool.query(`DROP DATABASE "${name}"`);
    }
  }
});

test('T21 本地副本演练：核对旧快照中的单对象删除和知识撤下', async (t) => {
  const network = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('隔离演练禁止真实外部请求');
  });
  const base = await mkdtemp(join(tmpdir(), 'parenting-object-recovery-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const journalEnv = {
    ACCOUNT_RECOVERY_JOURNAL: join(base, 'account-journal'),
    ACCOUNT_RECOVERY_KEY: randomBytes(32).toString('hex'),
  };
  const journal = readAccountRecoveryJournal(journalEnv);
  assert.ok(journal);
  const source = await createContextApp(t, { accountRecovery: journal });
  await initializeAccountRecovery(source.db, journal);
  const owner = await source.actor();
  const other = await source.actor();
  const deletedConversation = await source.conversation(owner);
  const otherConversation = await source.conversation(other);
  const createOperationId = randomUUID();
  const child = await source.call(owner, 'POST', '/api/children', {
    operationId: createOperationId,
    displayName: '虚构待删除档案',
    age: { kind: 'manual', months: 48, observedOn: todayInShanghai() },
  });
  assert.equal(child.statusCode, 201, child.body);
  const chat = await source.call(owner, 'POST', '/api/conversations', {
    operationId: randomUUID(),
    kind: 'child',
    childId: child.json().id,
    childVersion: child.json().version,
    question: '怎么一起共读？',
  });
  assert.equal(chat.statusCode, 201, chat.body);
  const conversation = chat.json().id;
  const { events } = await source.run(owner, conversation);
  const runId = events[0]!.runId;
  const draft = await source.call(
    owner,
    'GET',
    `/api/runs/${runId}/action-draft`,
  );
  assert.equal(draft.statusCode, 200, draft.body);
  const action = await source.call(owner, 'POST', '/api/actions', {
    operationId: randomUUID(),
    source: draft.json().source,
    title: '虚构待删除行动',
    steps: draft.json().steps,
    conditions: '',
  });
  assert.equal(action.statusCode, 201, action.body);
  const memory = await source.call(owner, 'POST', '/api/memories', {
    operationId: randomUUID(),
    source: { conversationId: conversation, runId },
    text: '虚构待删除记忆：只用已有材料。',
  });
  assert.equal(memory.statusCode, 201, memory.body);
  const deleted: DataDeletionTarget[] = [
    { targetType: 'action', targetId: action.json().id },
    { targetType: 'memory', targetId: memory.json().id },
    { targetType: 'conversation', targetId: deletedConversation },
    { targetType: 'child', targetId: child.json().id },
  ];
  const sources = createKnowledgeRepository(source.db);
  const vectors = createVectorRepository(source.db);
  const withdrawn = approvedKnowledge('withdrawn-fixture');
  const dependent = {
    ...approvedKnowledge('dependent-fixture'),
    dependencies: [
      {
        sourceId: withdrawn.sourceId,
        version: withdrawn.version,
        hash: manifestHash(withdrawn),
      },
    ],
  };
  for (const card of [
    withdrawn,
    dependent,
    approvedKnowledge('retained-fixture'),
  ]) {
    await sources.import(card, 0);
    await vectors.index(card.sourceId, manifestHash(card), profile, [
      testVector(),
    ]);
  }
  const dump = join(base, 'snapshot.dump');
  const copy = join(base, 'restore-copy.dump');
  const backupStart = performance.now();
  await runPostgresTool('pg_dump', source.url, ['-Fc', '--file', dump]);
  const backupMs = Math.round(performance.now() - backupStart);
  const recoveryPoint = new Date().toISOString();
  await copyFile(dump, copy);

  const sha256 = async (path: string) =>
    createHash('sha256')
      .update(await readFile(path))
      .digest('hex');

  assert.equal(await sha256(copy), await sha256(dump));
  await rm(dump);

  const lateCreateOperationId = randomUUID();
  const lateChild = await source.call(owner, 'POST', '/api/children', {
    operationId: lateCreateOperationId,
    displayName: '备份后创建的虚构档案',
    age: { kind: 'manual', months: 36, observedOn: todayInShanghai() },
  });
  assert.equal(lateChild.statusCode, 201, lateChild.body);
  const lateTarget: DataDeletionTarget = {
    targetType: 'child',
    targetId: lateChild.json().id,
  };

  for (const object of [...deleted, lateTarget]) {
    const preview = await source.call(
      owner,
      'POST',
      '/api/data-deletions/preview',
      object,
    );
    assert.equal(preview.statusCode, 200, preview.body);
    const receipt = await source.call(
      owner,
      'POST',
      '/api/data-deletions/confirm',
      {
        ...object,
        operationId: randomUUID(),
        previewToken: preview.json().previewToken,
      },
    );
    assert.equal(receipt.statusCode, 200, receipt.body);
  }
  await assert.rejects(
    sources.withdraw(withdrawn.sourceId, 1, '虚构撤下'),
    /需要配置/,
  );
  const knowledgeCli = fileURLToPath(
    new URL('../../src/knowledge/cli.ts', import.meta.url),
  );
  const withdrawal = await exec(
    process.execPath,
    [
      '--import',
      'tsx',
      knowledgeCli,
      'withdraw',
      '--source',
      withdrawn.sourceId,
      '--expected-revision',
      '1',
      '--reason',
      '虚构撤下',
    ],
    { timeout: 30000, env: { ...journalEnv, DATABASE_URL: source.url.href } },
  );
  assert.equal(JSON.parse(withdrawal.stdout).deletedVectors, 2);

  const name = `parenting_journal_${randomUUID().replaceAll('-', '')}_recovery`;
  const url = new URL(source.url);
  url.pathname = `/${name}`;
  await source.pool.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
  const restored = createDatabase(url.href);
  try {
    const restoreStart = performance.now();
    await runPostgresTool('pg_restore', url, [
      '--single-transaction',
      '--no-owner',
      '--no-privileges',
      '--dbname',
      name,
      copy,
    ]);
    const restoreMs = Math.round(performance.now() - restoreStart);

    const repository = dataDeletionRepository(
      restored.db,
      'synthetic-recovery-only',
    );

    const search = async () =>
      (
        await createVectorRepository(restored.db).search(
          profile,
          testVector(),
          48,
        )
      )
        .map(({ chunk }) => chunk.sourceId)
        .sort();

    assert.deepEqual(await search(), [
      'dependent-fixture',
      'retained-fixture',
      'withdrawn-fixture',
    ]);
    for (const object of deleted) {
      assert.equal(
        (await repository.preview(owner.id, object)).targetId,
        object.targetId,
      );
    }
    await assert.rejects(
      repository.preview(owner.id, lateTarget),
      /接口不存在/,
    );
    await assert.rejects(
      verifyAccountRecovery(restored.db, journal),
      /尚未应用/,
    );
    await restored.pool.query(
      "ALTER TABLE knowledge_documents ADD CONSTRAINT synthetic_withdrawal_failure CHECK (status = 'active')",
    );
    await assert.rejects(replayDeletionsAndWithdrawals(restored.db, journal));
    assert.equal(
      (await repository.preview(owner.id, deleted[0]!)).targetId,
      deleted[0]!.targetId,
    );
    await restored.pool.query(
      'ALTER TABLE knowledge_documents DROP CONSTRAINT synthetic_withdrawal_failure',
    );

    const replayStart = performance.now();
    assert.deepEqual(
      await replayDeletionsAndWithdrawals(restored.db, journal),
      {
        checkedDeletions: 0,
        deletedAccounts: 0,
        checkedObjectDeletions: 5,
        deletedObjects: 4,
        checkedWithdrawals: 1,
        withdrawnSources: 1,
      },
    );
    const replayMs = Math.round(performance.now() - replayStart);
    await verifyAccountRecovery(restored.db, journal);
    assert.equal(
      (await restored.pool.query('SELECT 1 FROM session')).rowCount,
      0,
    );
    for (const object of deleted) {
      await assert.rejects(repository.preview(owner.id, object), /接口不存在/);
    }
    assert.equal(
      (
        await restored.pool.query(
          'SELECT 1 FROM data_deletion_operations WHERE owner_id = $1 AND deleted_child_create_operation_id = ANY($2)',
          [owner.id, [createOperationId, lateCreateOperationId]],
        )
      ).rowCount,
      2,
    );
    assert.deepEqual(await search(), ['retained-fixture']);
    assert.deepEqual(
      (
        await restored.pool.query(
          'SELECT original_text, chinese_text FROM knowledge_document_versions WHERE source_id = $1',
          [withdrawn.sourceId],
        )
      ).rows,
      [{ original_text: null, chinese_text: null }],
    );
    const repeat = await replayDeletionsAndWithdrawals(restored.db, journal);
    assert.equal(repeat.checkedObjectDeletions, 0);
    assert.equal(repeat.checkedWithdrawals, 0);
    assert.equal(
      (
        await repository.preview(other.id, {
          targetType: 'conversation',
          targetId: otherConversation,
        })
      ).targetId,
      otherConversation,
    );
    assert.equal(network.mock.callCount(), 0);
    t.diagnostic(
      JSON.stringify({
        backupMs,
        restoreMs,
        replayMs,
        recoveryPoint,
        copiedOnSameHost: true,
      }),
    );
  } finally {
    try {
      await restored.pool.end();
    } finally {
      await source.pool.query(`DROP DATABASE "${name}"`);
    }
  }
});
