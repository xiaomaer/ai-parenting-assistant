import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  initializeAccountRecovery,
  settleCommittedAccountDeletion,
  upgradeAccountRecovery,
  verifyAccountRecovery,
} from '../src/data-deletions/account-recovery.js';
import {
  AccountRecoveryError,
  readAccountRecoveryJournal,
} from '../src/data-deletions/recovery-journal.js';
import { replayDeletionsAndWithdrawals } from '../src/data-deletions/replay-recovery.js';
import { accountRecoveryCheckpoint } from '../src/db/schema.js';
import { createContextApp, type ContextActor } from './helpers/context-app.js';

type App = Awaited<ReturnType<typeof createContextApp>>;
const password = 'Synthetic-password-2026';

async function journalFixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'parenting-journal-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'account-deletions');
  const journal = readAccountRecoveryJournal({
    ACCOUNT_RECOVERY_JOURNAL: path,
    ACCOUNT_RECOVERY_KEY: randomBytes(32).toString('hex'),
  });
  assert.ok(journal);
  return { journal, path };
}

async function confirm(f: App, actor: ContextActor) {
  const preview = await f.call(
    actor,
    'POST',
    '/api/account-deletion/preview',
    {},
  );
  assert.equal(preview.statusCode, 200);
  const { previewToken, receiptToken } = preview.json();
  const response = await f.call(
    actor,
    'POST',
    '/api/account-deletion/confirm',
    { previewToken, receiptToken, password },
  );
  return { response, receiptToken };
}

test('T21 注销记录随回滚清除，提交后可按检查点鉴别并拒绝被修改的文件', async (t) => {
  const { journal, path } = await journalFixture(t);
  const fixture = await createContextApp(t, { accountRecovery: journal });
  const owner = await fixture.actor();
  await fixture.conversation(owner);
  await initializeAccountRecovery(fixture.db, journal);
  await assert.rejects(verifyAccountRecovery(fixture.db), /需要配置/);
  await fixture.pool.query(
    'alter table account_deletion_receipts add constraint synthetic_failure check (false)',
  );
  assert.equal((await confirm(fixture, owner)).response.statusCode, 500);
  assert.equal((await fixture.call(owner, 'GET', '/api/me')).statusCode, 200);
  const rolledBack = await journal.read();
  assert.equal(rolledBack.pending, null);
  assert.deepEqual(rolledBack.completed, []);
  await fixture.pool.query(
    'alter table account_deletion_receipts drop constraint synthetic_failure',
  );
  assert.equal((await confirm(fixture, owner)).response.statusCode, 200);
  await verifyAccountRecovery(fixture.db, journal);
  const committed = await journal.read();
  assert.equal(committed.pending, null);
  assert.deepEqual(
    committed.completed.map((item) => 'accountId' in item && item.accountId),
    [owner.id],
  );
  const bytes = await readFile(path);
  assert.equal(bytes.includes(Buffer.from(owner.id)), false);
  assert.equal(bytes.includes(Buffer.from(owner.email)), false);
  await writeFile(path, bytes.subarray(0, -1));
  await assert.rejects(
    replayDeletionsAndWithdrawals(fixture.db, journal),
    /无法鉴别/,
  );
  await assert.rejects(verifyAccountRecovery(fixture.db, journal), /无法鉴别/);
  await rm(path);
  await assert.rejects(
    replayDeletionsAndWithdrawals(fixture.db, journal),
    /缺失/,
  );
});

test('T21 无法写入待确认记录时保留账号，提交后写入失败则依据检查点核实', async (t) => {
  const { journal } = await journalFixture(t);
  let unavailable: 'prepare' | 'complete' = 'prepare';
  const fixture = await createContextApp(t, {
    accountRecovery: {
      ...journal,
      async write(state, create) {
        if (unavailable === 'prepare' ? state.pending : state.completed.length)
          throw new AccountRecoveryError('虚构存储故障');
        await journal.write(state, create);
      },
    },
  });
  await initializeAccountRecovery(fixture.db, journal);
  const owner = await fixture.actor();
  assert.equal((await confirm(fixture, owner)).response.statusCode, 503);
  assert.equal((await fixture.call(owner, 'GET', '/api/me')).statusCode, 200);
  assert.equal((await journal.read()).pending, null);
  unavailable = 'complete';
  const uncertain = await confirm(fixture, owner);
  assert.equal(uncertain.response.statusCode, 503);
  assert.equal((await fixture.call(owner, 'GET', '/api/me')).statusCode, 401);
  const { pending } = await journal.read();
  assert.equal(
    pending && 'accountId' in pending && pending.accountId,
    owner.id,
  );
  const receipt = await fixture.app.inject({
    method: 'POST',
    url: '/api/account-deletion/receipt',
    headers: { origin: 'http://127.0.0.1:5173', 'x-csrf-protection': '1' },
    payload: { receiptToken: uncertain.receiptToken },
  });
  assert.equal(receipt.statusCode, 200);
  await assert.rejects(
    replayDeletionsAndWithdrawals(fixture.db, journal),
    /未确认/,
  );
  await assert.rejects(verifyAccountRecovery(fixture.db, journal), /未确认/);
  await settleCommittedAccountDeletion(fixture.db, journal);
  await verifyAccountRecovery(fixture.db, journal);
  assert.equal((await journal.read()).pending, null);
});

test('T21 已登记的数据库拒绝不带独立记录的注销', async (t) => {
  const { journal } = await journalFixture(t);
  const fixture = await createContextApp(t);
  const owner = await fixture.actor();
  await initializeAccountRecovery(fixture.db, journal);
  assert.equal((await confirm(fixture, owner)).response.statusCode, 503);
  assert.equal((await fixture.call(owner, 'GET', '/api/me')).statusCode, 200);
});

test('T21 升级账号专用记录后，覆盖起点前的备份仍隔离', async (t) => {
  const { journal } = await journalFixture(t);
  const source = await createContextApp(t);
  const old = await createContextApp(t);
  const owner = await old.actor();
  const journalId = randomUUID();
  await source.db.insert(accountRecoveryCheckpoint).values({ journalId });
  await old.db.insert(accountRecoveryCheckpoint).values({ journalId });
  await journal.write(
    { version: 1, id: journalId, completed: [], pending: null },
    true,
  );
  await assert.rejects(verifyAccountRecovery(source.db, journal), /升级/);
  await upgradeAccountRecovery(source.db, journal);
  await verifyAccountRecovery(source.db, journal);
  await assert.rejects(upgradeAccountRecovery(source.db, journal), /已覆盖/);
  await assert.rejects(
    replayDeletionsAndWithdrawals(old.db, journal),
    /早于完整覆盖起点/,
  );
  assert.equal((await old.call(owner, 'GET', '/api/me')).statusCode, 200);
});
