import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { initializeAccountRecovery } from '../src/data-deletions/account-recovery.js';
import { readAccountRecoveryJournal } from '../src/data-deletions/recovery-journal.js';
import { replayDeletionsAndWithdrawals } from '../src/data-deletions/replay-recovery.js';
import { verify } from '../src/knowledge/admin/evidence.js';
import {
  approvedKnowledge,
  createKnowledgeDatabase,
  knowledgeMigrations,
  seedLibrary,
} from './helpers/knowledge-database.js';

test('0022 只移除空旧表，外部依赖阻止升级，旧撤下记录不影响新版同名资料', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'parenting-retire-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const old = join(root, '0021');
  await cp(knowledgeMigrations, old, { recursive: true });
  const file = join(old, 'meta/_journal.json');
  const migrations = JSON.parse(await readFile(file, 'utf8'));
  migrations.entries = migrations.entries.filter(
    ({ idx }: { idx: number }) => idx <= 21,
  );
  await writeFile(file, JSON.stringify(migrations));
  const { db, pool } = await createKnowledgeDatabase(t, old);

  const upgrade = () => migrate(db, { migrationsFolder: knowledgeMigrations });

  const failsWith = (code: string) => (error: unknown) =>
    error instanceof Error &&
    error.cause instanceof Error &&
    'code' in error.cause &&
    error.cause.code === code;

  const tables = async () =>
    (
      await pool.query(
        "select tablename from pg_tables where schemaname='public' and tablename like 'knowledge_%'",
      )
    ).rowCount;

  assert.equal(await tables(), 7);
  const id = randomUUID();
  const [chunk] = await seedLibrary(db, approvedKnowledge(id));
  const journal = readAccountRecoveryJournal({
    ACCOUNT_RECOVERY_JOURNAL: join(root, 'journal'),
    ACCOUNT_RECOVERY_KEY: '12'.repeat(32),
  })!;
  await initializeAccountRecovery(db, journal);
  const state = await journal.read();
  assert.equal(state.version, 2);
  await journal.write({
    ...state,
    completed: [{ kind: 'withdrawal', id: randomUUID(), sourceId: id }],
  });
  await assert.rejects(replayDeletionsAndWithdrawals(db, journal), /旧库/);
  await pool.query(
    "insert into knowledge_operations (id,account_id,source_id,action,request_id) values ('1','account','source','import','req')",
  );
  await assert.rejects(upgrade(), failsWith('P0001'));
  assert.equal(await tables(), 7);
  assert.equal(
    (await pool.query('select 1 from knowledge_operations')).rowCount,
    1,
  );
  await pool.query('delete from knowledge_operations');
  await pool.query(
    'create view legacy_dependency as select id from knowledge_jobs',
  );
  await assert.rejects(upgrade(), failsWith('2BP01'));
  assert.equal(await tables(), 7);
  await pool.query('drop view legacy_dependency');
  await upgrade();
  await upgrade();
  assert.equal(await tables(), 0);
  const result = await replayDeletionsAndWithdrawals(db, journal);
  assert.equal(result.checkedWithdrawals, 1);
  assert.equal(result.withdrawnSources, 0);
  assert.equal(
    (await replayDeletionsAndWithdrawals(db, journal)).checkedWithdrawals,
    0,
  );
  assert.equal((await verify(db, [chunk!.id], 30))[0]?.sourceId, id);
});
