import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildApp } from '../../src/app.js';
import { createAuth } from '../../src/auth/auth.js';
import { readAuthConfig, readDatabaseUrl } from '../../src/config.js';
import {
  initializeAccountRecovery,
  verifyAccountRecovery,
} from '../../src/data-deletions/account-recovery.js';
import { readAccountRecoveryJournal } from '../../src/data-deletions/recovery-journal.js';
import { createDatabase } from '../../src/db/client.js';
import { readModelConfig } from '../../src/models/config.js';
import { createContextApp } from '../helpers/context-app.js';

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
