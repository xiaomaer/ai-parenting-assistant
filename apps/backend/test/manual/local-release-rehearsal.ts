import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  createKnowledgeDatabase,
  knowledgeMigrations,
} from '../helpers/knowledge-database.js';

const exec = promisify(execFile);

async function freePort() {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', resolve);
  });
  const address = socket.address();
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  assert.ok(address && typeof address !== 'string');
  return address.port;
}

test('T21 构建产物迁移旧库，失败时应用不放行，修复后可重复迁移', async (t) => {
  const previous = await mkdtemp(
    join(tmpdir(), 'parenting-release-migrations-'),
  );
  t.after(() => rm(previous, { recursive: true, force: true }));
  await cp(knowledgeMigrations, previous, { recursive: true });
  const journalPath = join(previous, 'meta/_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8'));
  const checkpointIndex = journal.entries.findIndex(
    ({ tag }: { tag: string }) => tag === '0019_account_recovery_checkpoint',
  );
  assert.ok(checkpointIndex > 0);
  journal.entries = journal.entries.slice(0, checkpointIndex);
  await writeFile(journalPath, JSON.stringify(journal));
  const { pool, url } = await createKnowledgeDatabase(t, previous);
  const accountId = randomUUID();
  await pool.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)', [
    accountId,
    '虚构迁移账号',
    'local-release@example.invalid',
  ]);
  const backend = fileURLToPath(new URL('../../dist/', import.meta.url));
  const env = {
    DATABASE_URL: url.href,
    BETTER_AUTH_SECRET: 'fictional-release-check-at-least-32-characters',
    AUTH_BASE_URL: 'http://127.0.0.1:5173',
    BACKEND_HOST: '127.0.0.1',
    BACKEND_PORT: String(await freePort()),
    MODEL_MODE: 'disabled',
    KNOWLEDGE_ENABLED: 'false',
    WEATHER_ENABLED: 'false',
  };

  const run = (entry: string) =>
    exec(process.execPath, [join(backend, entry)], {
      env,
      timeout: 10000,
    });

  // 只在随机旧库制造目的表冲突，让正式迁移从发布入口失败。
  await pool.query(
    'CREATE TABLE account_recovery_checkpoint (synthetic boolean)',
  );
  await assert.rejects(run('db/migrate.js'), /数据库迁移失败/);
  await assert.rejects(run('server.js'), /后端启动失败/);
  assert.deepEqual(
    (
      await pool.query(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'account_recovery_checkpoint'",
      )
    ).rows,
    [{ column_name: 'synthetic' }],
  );
  await pool.query('DROP TABLE account_recovery_checkpoint');
  for (let attempt = 0; attempt < 2; attempt++)
    assert.match((await run('db/migrate.js')).stdout, /数据库迁移完成/);
  assert.equal(
    (await pool.query('SELECT 1 FROM account_recovery_checkpoint')).rowCount,
    0,
  );
  assert.equal(
    (await pool.query('SELECT 1 FROM "user" WHERE id = $1', [accountId]))
      .rowCount,
    1,
  );
});
