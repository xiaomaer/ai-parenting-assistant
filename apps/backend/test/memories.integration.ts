import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { todayInShanghai, type Memory } from '@parenting/contracts';
import { createContextApp, type ContextActor } from './helpers/context-app.js';
import { knowledgeMigrations } from './helpers/knowledge-database.js';

// 私有接口验收只使用注入的聊天替身。
process.env.KNOWLEDGE_ENABLED = 'false';

type ContextApp = Awaited<ReturnType<typeof createContextApp>>;

async function childConversation(app: ContextApp, actor: ContextActor) {
  const childResponse = await app.call(actor, 'POST', '/api/children', {
    operationId: randomUUID(),
    displayName: '虚构同名孩子',
    age: { kind: 'manual', months: 48, observedOn: todayInShanghai() },
  });
  assert.equal(childResponse.statusCode, 201, childResponse.body);
  const child = childResponse.json<{ id: string; version: number }>();
  const response = await app.call(actor, 'POST', '/api/conversations', {
    operationId: randomUUID(),
    kind: 'child',
    childId: child.id,
    childVersion: child.version,
    question: '平时喜欢亲子共读。',
  });
  assert.equal(response.statusCode, 201, response.body);
  return {
    childId: child.id,
    conversationId: response.json<{ id: string }>().id,
  };
}

test('T13 私有记忆接口：确认、分页、范围、版本、来源和零模型调用', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const another = await f.actor();
  const a = await childConversation(f, owner);
  const b = await childConversation(f, owner);
  const foreign = await childConversation(f, another);
  const original = await f.run(
    owner,
    a.conversationId,
    f.payload('每次共读十分钟。'),
  );
  const runId = original.events[0]!.runId;
  const result = original.events.find((event) => event.type === 'answer.final');
  assert.ok(result);
  const bRun = (await f.run(owner, b.conversationId)).events[0]!.runId;
  const temporary = await f.conversation(owner);
  const temporaryRun = (await f.run(owner, temporary)).events[0]!.runId;
  const before = { ...f.counts };
  const url = '/api/memories';

  const makeInput = (
    text: string,
    source = { conversationId: a.conversationId, runId },
  ) => ({
    operationId: randomUUID(),
    source,
    text,
  });

  const request = (
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    payload?: object,
    who = owner,
    headers: Record<string, string> = {},
  ) =>
    f.app.inject({
      method,
      url: path,
      headers: {
        cookie: who.cookie,
        origin: 'http://127.0.0.1:5173',
        'x-csrf-protection': '1',
        ...headers,
      },
      ...(payload ? { payload } : {}),
    });

  const initial = await request('GET', `${url}?childId=${a.childId}`);
  assert.equal(initial.statusCode, 200, initial.body);
  assert.equal(initial.headers['cache-control'], 'no-store');
  assert.deepEqual(initial.json(), { items: [], hasMore: false });
  const [countBefore] = (
    await f.pool.query('SELECT count(*) FROM memory_operations')
  ).rows;
  assert.equal(countBefore.count, '0');

  const rejected = [
    [makeInput('他人来源'), 404, another],
    [
      makeInput('相同账号的另一个孩子来源', {
        conversationId: a.conversationId,
        runId: bRun,
      }),
      404,
      owner,
    ],
    [
      makeInput('助手内容', {
        conversationId: a.conversationId,
        runId: result.result.messageId,
      }),
      404,
      owner,
    ],
    [
      makeInput('临时会话', { conversationId: temporary, runId: temporaryRun }),
      409,
      owner,
    ],
    [makeInput('\u200b'), 400, owner],
    [makeInput('𠀀'.repeat(501)), 400, owner],
    [{ ...makeInput('客户端伪造归属'), childId: foreign.childId }, 400, owner],
  ] as const;
  for (const [input, status, actor] of rejected) {
    const response = await request('POST', url, input, actor);
    assert.equal(response.statusCode, status, response.body);
  }
  const input = makeInput('  每次共读１０分钟。  ');
  assert.equal(
    (
      await request('POST', url, input, owner, {
        origin: 'http://invalid.example',
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (await request('POST', url, input, owner, { 'x-csrf-protection': '0' }))
      .statusCode,
    403,
  );
  assert.equal(
    (await f.app.inject({ method: 'GET', url: `${url}?childId=${a.childId}` }))
      .statusCode,
    401,
  );
  const [counts] = (
    await f.pool.query(
      'SELECT (SELECT count(*) FROM memories) AS records, (SELECT count(*) FROM memory_operations) AS operations',
    )
  ).rows;
  assert.deepEqual(counts, { records: '0', operations: '0' });

  const responses = await Promise.all([
    request('POST', url, input),
    request('POST', url, { ...input, text: '每次共读10分钟。' }),
  ]);
  for (const response of responses)
    assert.equal(response.statusCode, 201, response.body);
  const memory = responses[0]!.json<Memory>();
  assert.deepEqual(memory, responses[1]!.json());
  assert.equal(memory.version, 1);
  assert.equal(memory.childId, a.childId);
  assert.equal(memory.text, '每次共读10分钟。');
  assert.equal(memory.sourceState, 'current');
  assert.deepEqual(memory.source, input.source);
  assert.equal(
    (await request('POST', url, { ...input, text: '不同内容' })).statusCode,
    409,
  );

  const path = `${url}/${memory.id}`;
  assert.deepEqual((await request('GET', path)).json(), memory);
  assert.equal(
    (await request('GET', path, undefined, another)).statusCode,
    404,
  );
  assert.equal(
    (await request('GET', `${url}?childId=${foreign.childId}`)).statusCode,
    404,
  );
  assert.deepEqual(
    (await request('GET', `${url}?childId=${b.childId}`)).json(),
    { items: [], hasMore: false },
  );
  const second = await request('POST', url, makeInput('只用家里现有的书。'));
  assert.equal(second.statusCode, 201, second.body);
  const page1 = (
    await request('GET', `${url}?childId=${a.childId}&limit=1`)
  ).json();
  const page2 = (
    await request('GET', `${url}?childId=${a.childId}&limit=1&offset=1`)
  ).json();
  assert.equal(page1.hasMore, true);
  assert.equal(page2.hasMore, false);
  assert.deepEqual(
    new Set([page1.items[0].id, page2.items[0].id]),
    new Set([memory.id, second.json().id]),
  );

  const edit = {
    operationId: randomUUID(),
    expectedVersion: 1,
    text: '每次共读二十分钟。',
  };
  assert.equal((await request('PATCH', path, edit, another)).statusCode, 404);
  assert.equal(
    (await request('PATCH', path, { ...edit, operationId: input.operationId }))
      .statusCode,
    409,
  );
  const edits = await Promise.all([
    request('PATCH', path, edit),
    request('PATCH', path, edit),
  ]);
  for (const response of edits)
    assert.equal(response.statusCode, 200, response.body);
  const corrected = edits[0]!.json<Memory>();
  assert.deepEqual(corrected, edits[1]!.json());
  assert.equal(corrected.version, 2);
  assert.equal(corrected.text, edit.text);
  assert.equal(corrected.confirmedAt, memory.confirmedAt);
  assert.equal(
    (await request('PATCH', path, { ...edit, operationId: randomUUID() }))
      .statusCode,
    409,
  );
  assert.deepEqual(f.counts, before);

  const concurrent = await Promise.all(
    ['共读二十五分钟。', '共读三十分钟。'].map((text) =>
      request('PATCH', path, {
        operationId: randomUUID(),
        expectedVersion: 2,
        text,
      }),
    ),
  );
  assert.deepEqual(
    concurrent.map((response) => response.statusCode).sort(),
    [200, 409],
  );
  const replacement = await f.run(owner, a.conversationId, {
    ...f.payload('今天我们想尝试别的活动。'),
    replacesRunId: runId,
    expectedHeadId: runId,
  });
  assert.ok(replacement.events.some((event) => event.type === 'answer.final'));
  const stale = await request('POST', url, makeInput('不再采用的旧消息'));
  assert.equal(stale.statusCode, 409, stale.body);
  const retained = (await request('GET', path)).json<Memory>();
  assert.equal(retained.sourceState, 'historical');
  assert.equal(retained.version, 3);
  assert.equal(
    (await request('POST', '/api/auth/sign-out', {})).statusCode,
    200,
  );
  assert.equal((await request('GET', path)).statusCode, 401);

  const insert = (childId: string, sourceRunId: string, accountId = owner.id) =>
    f.pool.query(
      'INSERT INTO memories (id, owner_id, child_id, source_conversation_id, source_run_id, text) VALUES ($1, $2, $3, $4, $5, $6)',
      [
        randomUUID(),
        accountId,
        childId,
        a.conversationId,
        sourceRunId,
        '虚构约束检查',
      ],
    );

  await assert.rejects(insert(b.childId, runId), {
    code: '23503',
    constraint: 'memories_source_conversation_fk',
  });
  await assert.rejects(insert(a.childId, bRun), {
    code: '23503',
    constraint: 'memories_source_run_fk',
  });
  await assert.rejects(insert(foreign.childId, runId), {
    code: '23503',
    constraint: 'memories_child_owner_fk',
  });
  await assert.rejects(
    f.pool.query(
      'INSERT INTO memory_operations (owner_id, operation_id, memory_id, request_hash) VALUES ($1, $2, $3, $4)',
      [owner.id, input.operationId, randomUUID(), 'duplicate'],
    ),
    { code: '23505' },
  );
});

test('T13 从已有会话、行动和摘要的旧库升级', async (t) => {
  const legacy = await mkdtemp(join(tmpdir(), 'parenting-memory-migration-'));
  t.after(() => rm(legacy, { recursive: true, force: true }));
  const journal = JSON.parse(
    await readFile(join(knowledgeMigrations, 'meta/_journal.json'), 'utf8'),
  ) as {
    entries: { tag: string }[];
  };
  const index = journal.entries.findIndex(
    ({ tag }) => tag === '0014_long_term_memory',
  );
  assert.ok(index > 0);
  journal.entries = journal.entries.slice(0, index);
  await mkdir(join(legacy, 'meta'));
  await writeFile(join(legacy, 'meta/_journal.json'), JSON.stringify(journal));
  await Promise.all(
    journal.entries.map(({ tag }) =>
      copyFile(
        join(knowledgeMigrations, `${tag}.sql`),
        join(legacy, `${tag}.sql`),
      ),
    ),
  );

  const f = await createContextApp(t, { migrationsFolder: legacy });
  const owner = await f.actor();
  const childId = randomUUID();
  const conversationId = randomUUID();
  await f.pool.query(
    'INSERT INTO profiles (id, owner_id, display_name) VALUES ($1,$2,$3)',
    [childId, owner.id, '虚构旧档案'],
  );
  await f.pool.query(
    `INSERT INTO conversations (id, owner_id, child_id, subject_name, question, operation_id, request_hash)
    VALUES ($1,$2,$3,'虚构旧档案','旧问题',$4,'legacy-conversation')`,
    [conversationId, owner.id, childId, randomUUID()],
  );
  const runId = randomUUID();
  const actionId = randomUUID();
  const message = '虚构旧消息：每天共读十分钟。';
  // 旧库验收固定使用 0013 的列，避免应用仓储依赖后续迁移。
  await f.pool.query(
    `INSERT INTO runs (id, owner_id, conversation_id, origin_session_id, operation_id,
      request_hash, conversation_version, context_version, scenario, input_text,
      mode, project, model, status, reason, deadline)
    VALUES ($1,$2,$3,'legacy-session',$4,'legacy-request',1,'1:0','chat',$5,
      'google','legacy-project','legacy-model','completed','OK',now())`,
    [runId, owner.id, conversationId, randomUUID(), message],
  );
  await f.pool.query(
    `INSERT INTO actions (id, owner_id, child_id, conversation_id, source_run_id,
      source, subject_name, source_created_at, title, steps, conditions)
    VALUES ($1,$2,$3,$4,$5,$6,'虚构旧档案',now(),'虚构行动','共读十分钟。','')`,
    [
      actionId,
      owner.id,
      childId,
      conversationId,
      runId,
      { runId, conversationId },
    ],
  );
  await f.pool.query(
    `INSERT INTO conversation_summaries (conversation_id, owner_id, mode, conversation_version,
      history_start_at, summary_revision, format_version, items, covered_through_at,
      covered_through_id, created_by_run_id)
    SELECT id, owner_id, 'google', version, history_start_at, summary_revision,
      'summary-v1', $2::jsonb, now(), $3, $3 FROM conversations WHERE id=$1`,
    [
      conversationId,
      JSON.stringify([
        { sourceRunId: runId, kind: 'constraint', text: message },
      ]),
      runId,
    ],
  );

  const snapshot = () =>
    f.pool.query(
      `SELECT
    (SELECT to_jsonb(c) FROM conversations c WHERE id=$1) AS conversation,
    (SELECT to_jsonb(a) FROM actions a WHERE id=$2) AS action,
    (SELECT to_jsonb(s) FROM conversation_summaries s WHERE conversation_id=$1) AS summary`,
      [conversationId, actionId],
    );

  const before = (await snapshot()).rows[0];
  assert.ok(before.conversation && before.action && before.summary);
  await migrate(f.db, { migrationsFolder: knowledgeMigrations });
  await migrate(f.db, { migrationsFolder: knowledgeMigrations });
  assert.deepEqual((await snapshot()).rows[0], {
    ...before,
    conversation: { ...before.conversation, deletion_reset_version: 1 },
  });
  const response = await f.call(
    owner,
    'GET',
    `/api/memories?childId=${childId}`,
  );
  assert.equal(response.statusCode, 200, response.body);
  assert.deepEqual(response.json(), { items: [], hasMore: false });
});
