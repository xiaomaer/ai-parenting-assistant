import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  copyFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from '../src/db/client.js';
import { readDatabaseUrl } from '../src/config.js';
import { knowledgeMigrations } from './helpers/knowledge-database.js';

test('T12 0012：真实旧库升级保留三类终态和 B v1，背景不回填为今天', async (t) => {
  const url = new URL(
    readDatabaseUrl({ DATABASE_URL: process.env.TEST_DATABASE_URL }),
  );
  assert.match(url.pathname, /_test$/);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  const admin = createDatabase(url.toString());
  const name = `parenting_t12_${randomUUID().replaceAll('-', '')}_test`;
  await admin.pool.query(`CREATE DATABASE "${name}"`);
  url.pathname = `/${name}`;
  const connection = createDatabase(url.toString());
  const old = await mkdtemp(join(tmpdir(), 'parenting-t12-migration-'));
  t.after(async () => {
    await connection.pool.end();
    await admin.pool.query(`DROP DATABASE "${name}"`);
    await admin.pool.end();
    await rm(old, { recursive: true, force: true });
  });
  const journal = JSON.parse(
    await readFile(join(knowledgeMigrations, 'meta/_journal.json'), 'utf8'),
  );
  journal.entries = journal.entries.filter(
    (entry: { idx: number }) => entry.idx <= 11,
  );
  await mkdir(join(old, 'meta'));
  await writeFile(join(old, 'meta/_journal.json'), JSON.stringify(journal));
  for (const entry of journal.entries)
    await copyFile(
      join(knowledgeMigrations, `${entry.tag}.sql`),
      join(old, `${entry.tag}.sql`),
    );
  await migrate(connection.db, { migrationsFolder: old });
  const owner = randomUUID(),
    conversation = randomUUID();
  const created = new Date('2026-11-01T01:02:03.000Z');
  await connection.pool.query(
    'INSERT INTO "user"(id,name,email) VALUES($1,$2,$3)',
    [owner, '虚构迁移账号', `${owner}@example.invalid`],
  );
  await connection.pool.query(
    'INSERT INTO conversations(id,owner_id,subject_name,question,operation_id,request_hash,created_at,history_start_at) VALUES($1,$2,$3,$4,$5,$6,$7,$7)',
    [
      conversation,
      owner,
      '临时对象',
      '迁移测试',
      randomUUID(),
      'synthetic',
      created,
    ],
  );
  for (const status of ['completed', 'failed', 'cancelled', 'knowledge']) {
    const text = '迁移前的旧回答';
    const result =
      status === 'knowledge'
        ? {
            messageId: randomUUID(),
            answerType: 'knowledge-chat',
            policyVersion: 'knowledge-enhanced-v1',
            text,
            retrievalStatus: 'empty',
            knowledgeProvided: false,
            citations: [],
            prototype: true,
            saveAllowed: false,
          }
        : status === 'completed'
          ? {
              messageId: randomUUID(),
              answerType: 'prototype',
              prototype: true,
              saveAllowed: false,
              text,
              blocks: [
                {
                  blockId: randomUUID(),
                  order: 1,
                  type: 'context',
                  text,
                  citationIds: [],
                  appliesTo: 'general',
                },
              ],
            }
          : null;
    await connection.pool.query(
      'INSERT INTO runs(id,owner_id,conversation_id,origin_session_id,operation_id,request_hash,conversation_version,context_version,scenario,input_text,mode,project,model,status,reason,deadline,result) VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,$9,$10,$11,$12,$13,$14,now(),$15)',
      [
        randomUUID(),
        owner,
        conversation,
        'synthetic-session',
        randomUUID(),
        'synthetic',
        '1:0',
        'chat',
        '原问题',
        'google',
        'synthetic',
        'synthetic',
        status === 'knowledge' ? 'completed' : status,
        status === 'completed' || status === 'knowledge'
          ? 'OK'
          : status === 'failed'
            ? 'INTERRUPTED'
            : 'USER_CANCELLED',
        result ? JSON.stringify(result) : null,
      ],
    );
  }
  const before = (
    await connection.pool.query('SELECT id,status,result FROM runs ORDER BY id')
  ).rows;
  await migrate(connection.db, { migrationsFolder: knowledgeMigrations });
  await migrate(connection.db, { migrationsFolder: knowledgeMigrations });
  assert.deepEqual(
    (
      await connection.pool.query(
        'SELECT id,status,result FROM runs ORDER BY id',
      )
    ).rows,
    before,
  );
  const background = (
    await connection.pool.query(
      'SELECT * FROM conversation_backgrounds WHERE conversation_id=$1',
      [conversation],
    )
  ).rows;
  assert.equal(background.length, 1);
  assert.equal(background[0].started_at.toISOString(), created.toISOString());
  assert.equal(background[0].version, 1);
  assert.equal(
    (await connection.pool.query('SELECT count(*) FROM actions')).rows[0].count,
    '0',
  );
  assert.ok(
    (
      await connection.pool.query(
        'SELECT action_context,action_payload FROM runs',
      )
    ).rows.every(
      (row) => row.action_context === null && row.action_payload === null,
    ),
  );
});
