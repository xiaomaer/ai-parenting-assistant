import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  todayInShanghai,
  type ActionCard,
  type ChildCreate,
  type ChildDeletionPreview,
  type ConversationDeletionPreview,
  type DataDeletionReceipt,
  type Memory,
} from '@parenting/contracts';
import { deletionPreviewTokens } from '../src/data-deletions/preview-token.js';
import { knowledgeEmbeddingProfile } from '../src/knowledge/embedding-profile.js';
import { manifestHash } from '../src/knowledge/manifest.js';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { createVectorRepository } from '../src/knowledge/vector-repository.js';
import { runRepository } from '../src/runs/repository.js';
import { createRunner } from '../src/runs/runner.js';
import { createContextApp, type ContextActor } from './helpers/context-app.js';
import { readFrames } from './helpers/excerpt-app.js';
import { approvedKnowledge, testVector } from './helpers/knowledge-database.js';
import { googleTextResponse } from './helpers/weather.js';

process.env.KNOWLEDGE_ENABLED = 'false';

type Fixture = Awaited<ReturnType<typeof createContextApp>>;
type Child = { id: string; version: number };
const previewUrl = '/api/data-deletions/preview';
const confirmUrl = '/api/data-deletions/confirm';
const origin = 'http://127.0.0.1:5173';
const marker = '虚构长期偏好：一起读十分钟。';
const priorTopic = '旧会话独有话题标记：共读之前先排好木块。';
const tokenSecret = 'synthetic-context-secret-at-least-32-characters';

const targetFor = (targetId: string) => ({
  targetType: 'conversation' as const,
  targetId,
});

const childTarget = (targetId: string) => ({
  targetType: 'child' as const,
  targetId,
});

const receiptUrl = (targetId: string, targetType = 'conversation') =>
  `/api/data-deletions/receipts?targetType=${targetType}&targetId=${targetId}`;

const confirmRequest = (plan: ConversationDeletionPreview) => ({
  ...targetFor(plan.targetId),
  previewToken: plan.previewToken,
  operationId: randomUUID(),
});

async function preview(f: Fixture, owner: ContextActor, id: string) {
  const response = await f.call(owner, 'POST', previewUrl, targetFor(id));
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers['cache-control'], 'no-store');
  const result = response.json<ConversationDeletionPreview>();
  assert.equal(result.targetType, 'conversation');
  assert.equal(result.targetId, id);
  assert.equal(result.keepsChatHistory, false);
  return result;
}

async function previewChild(f: Fixture, owner: ContextActor, id: string) {
  const response = await f.call(owner, 'POST', previewUrl, childTarget(id));
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers['cache-control'], 'no-store');
  const result = response.json<ChildDeletionPreview>();
  assert.equal(result.targetType, 'child');
  assert.equal(result.targetId, id);
  assert.deepEqual(result.child, { id, displayName: '同名虚构孩子' });
  assert.equal(result.keepsChatHistory, false);
  assert.equal(result.resetsChatContext, false);
  return result;
}

async function createChild(f: Fixture, owner: ContextActor) {
  const response = await f.call(owner, 'POST', '/api/children', childInput());
  assert.equal(response.statusCode, 201, response.body);
  return response.json<Child>();
}

function childInput(): ChildCreate {
  return {
    operationId: randomUUID(),
    displayName: '同名虚构孩子',
    age: { kind: 'manual', months: 48, observedOn: todayInShanghai() },
  };
}

function confirmChild(plan: ChildDeletionPreview) {
  return {
    ...childTarget(plan.targetId),
    previewToken: plan.previewToken,
    operationId: randomUUID(),
  };
}

async function childChat(f: Fixture, owner: ContextActor, child: Child) {
  const response = await f.call(owner, 'POST', '/api/conversations', {
    operationId: randomUUID(),
    kind: 'child',
    childId: child.id,
    childVersion: child.version,
    question: '怎么一起共读？',
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<{ id: string }>().id;
}

async function saveMemory(
  f: Fixture,
  owner: ContextActor,
  conversationId: string,
  runId: string,
) {
  const response = await f.call(owner, 'POST', '/api/memories', {
    operationId: randomUUID(),
    source: { conversationId, runId },
    text: marker,
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<Memory>();
}

async function saveAction(f: Fixture, owner: ContextActor, runId: string) {
  const draft = await f.call(owner, 'GET', `/api/runs/${runId}/action-draft`);
  assert.equal(draft.statusCode, 200, draft.body);
  const response = await f.call(owner, 'POST', '/api/actions', {
    operationId: randomUUID(),
    source: draft.json().source,
    title: '虚构共读行动',
    steps: marker,
    conditions: '',
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<ActionCard>();
}

async function seedActiveRun(f: Fixture, source: string, action?: ActionCard) {
  const id = randomUUID();
  const actionContext = action
    ? {
        actionId: action.id,
        expectedVersion: action.version,
        excerpt: action.steps,
        feedbackFields: [],
      }
    : null;
  await f.pool.query(
    `insert into runs (
       id, owner_id, conversation_id, origin_session_id, operation_id, request_hash, conversation_version,
       context_version, scenario, input_text, mode, project, model, status, deadline, action_context, action_payload
     ) select $2, owner_id, conversation_id, origin_session_id, $3, request_hash, conversation_version,
       context_version, scenario, '独立的在途测试轮次', mode, project, model, 'streaming',
       now() + interval '90 seconds', $4, $5 from runs where id = $1`,
    [source, id, randomUUID(), actionContext, action?.steps ?? null],
  );
  return id;
}

test('T15 会话删除契约：临时会话、访问范围、签名与按类型隔离的回执', async (t) => {
  const f = await createContextApp(t, {
    knowledge: {
      minimumScore: 0.65,
      embed: async () => assert.fail('删除流程发出了知识检索请求'),
      rerank: null,
    },
  });
  const owner = await f.actor();
  const other = await f.actor();
  const id = await f.conversation(owner);
  const target = targetFor(id);
  const result = await preview(f, owner, id);
  assert.equal(result.conversation.kind, 'temporary');
  assert.ok(result.conversation.question);
  assert.equal(result.resetsChatContext, false);
  assert.deepEqual(result.affected, {
    conversations: 1,
    resetConversations: 0,
    messages: 0,
    activeRuns: 0,
    summaries: 0,
    actions: 0,
    feedbacks: 0,
    memories: 0,
    backgrounds: 0,
    privateReferences: 0,
    attachments: 0,
  });

  const tokens = deletionPreviewTokens(tokenSecret);
  const token = tokens.read(owner.id, target, result.previewToken);
  assert.ok(token);
  assert.equal(token.expires, Date.parse(result.expiresAt));
  assert.equal(tokens.read(other.id, target, result.previewToken), null);
  assert.equal(
    tokens.read(
      owner.id,
      { ...target, targetType: 'memory' },
      result.previewToken,
    ),
    null,
  );
  assert.equal(
    tokens.read(owner.id, targetFor(randomUUID()), result.previewToken),
    null,
  );
  const clock = t.mock.method(Date, 'now', () => token.expires);
  assert.equal(tokens.read(owner.id, target, result.previewToken), null);
  clock.mock.restore();

  const confirmation = confirmRequest(result);
  for (const [url, payload] of [
    [previewUrl, target],
    [confirmUrl, confirmation],
  ] as const) {
    for (const [headers, status] of [
      [{ origin, 'x-csrf-protection': '1' }, 401],
      [{ origin, cookie: owner.cookie }, 403],
      [
        {
          origin: 'https://untrusted.example',
          'x-csrf-protection': '1',
          cookie: owner.cookie,
        },
        403,
      ],
    ] as const) {
      const rejected = await f.app.inject({
        method: 'POST',
        url,
        headers,
        payload,
      });
      assert.equal(rejected.statusCode, status);
      assert.doesNotMatch(rejected.body, /previewToken|subjectName|affected/);
    }
  }
  for (const payload of [
    { ...target, targetType: 'account' },
    targetFor('bad-id'),
    { ...target, extra: true },
  ]) {
    assert.equal(
      (await f.call(owner, 'POST', previewUrl, payload)).statusCode,
      400,
    );
  }
  const missing = await f.call(
    owner,
    'POST',
    previewUrl,
    targetFor(randomUUID()),
  );
  const forbidden = await f.call(other, 'POST', previewUrl, target);
  assert.equal(missing.statusCode, 404);
  assert.equal(forbidden.statusCode, 404);
  assert.deepEqual(missing.json(), forbidden.json());
  assert.equal(
    (
      await f.call(owner, 'POST', confirmUrl, {
        ...confirmation,
        previewToken: 'bad-token',
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (await f.call(other, 'POST', confirmUrl, confirmation)).statusCode,
    409,
  );
  assert.equal(
    (await f.call(owner, 'GET', `/api/conversations/${id}`)).statusCode,
    200,
  );
  assert.equal((await f.call(owner, 'GET', receiptUrl(id))).statusCode, 404);
  assert.equal(
    (await f.call(owner, 'GET', receiptUrl('bad-id'))).statusCode,
    400,
  );
  assert.equal(
    (await f.call(owner, 'GET', receiptUrl(id, 'memory'))).statusCode,
    400,
  );
  assert.equal(
    (await f.app.inject({ method: 'GET', url: receiptUrl(id) })).statusCode,
    401,
  );
  assert.equal(
    (await f.pool.query('select 1 from data_deletion_operations')).rowCount,
    0,
  );

  const applied = await f.call(owner, 'POST', confirmUrl, confirmation);
  assert.equal(applied.statusCode, 200, applied.body);
  const receipt = applied.json<DataDeletionReceipt>();
  assert.equal(receipt.status, 'completed');
  assert.equal(receipt.targetId, id);
  assert.equal(receipt.operationId, confirmation.operationId);
  assert.deepEqual(receipt.affected, result.affected);
  assert.doesNotMatch(
    applied.body,
    /question|subjectName|previewToken|requestHash/,
  );
  assert.equal(
    (await f.call(owner, 'GET', `/api/conversations/${id}`)).statusCode,
    404,
  );
  const recovered = await f.call(owner, 'GET', receiptUrl(id));
  assert.equal(recovered.statusCode, 200, recovered.body);
  assert.equal(recovered.headers['cache-control'], 'no-store');
  assert.deepEqual(recovered.json(), receipt);
  assert.equal((await f.call(other, 'GET', receiptUrl(id))).statusCode, 404);
  assert.equal(
    (await f.call(owner, 'GET', receiptUrl(id, 'action'))).statusCode,
    404,
  );
  assert.deepEqual(f.counts, { summaries: 0, answers: 0 });
});

test('T15 孩子档案只读预览：空档案、签名、授权及回执读取边界', async (t) => {
  const f = await createContextApp(t, {
    knowledge: {
      minimumScore: 0.65,
      embed: async () => assert.fail('档案预览发出了知识检索请求'),
      rerank: null,
    },
  });
  const owner = await f.actor();
  const other = await f.actor();
  const child = await createChild(f, owner);
  const target = childTarget(child.id);
  const result = await previewChild(f, owner, child.id);
  assert.deepEqual(result.affected, {
    conversations: 0,
    messages: 0,
    activeRuns: 0,
    summaries: 0,
    actions: 0,
    feedbacks: 0,
    memories: 0,
    backgrounds: 0,
    privateReferences: 0,
    attachments: 0,
  });
  const tokens = deletionPreviewTokens(tokenSecret);
  const signed = tokens.read(owner.id, target, result.previewToken);
  assert.ok(signed);
  assert.equal(signed.expires, Date.parse(result.expiresAt));
  assert.equal(tokens.read(other.id, target, result.previewToken), null);
  assert.equal(
    tokens.read(owner.id, targetFor(child.id), result.previewToken),
    null,
  );
  const clock = t.mock.method(Date, 'now', () => signed.expires);
  assert.equal(tokens.read(owner.id, target, result.previewToken), null);
  clock.mock.restore();

  const missing = await f.call(
    owner,
    'POST',
    previewUrl,
    childTarget(randomUUID()),
  );
  const forbidden = await f.call(other, 'POST', previewUrl, target);
  assert.equal(missing.statusCode, 404);
  assert.equal(forbidden.statusCode, 404);
  assert.deepEqual(forbidden.json(), missing.json());
  for (const [headers, status] of [
    [{ origin, 'x-csrf-protection': '1' }, 401],
    [{ origin, cookie: owner.cookie }, 403],
    [
      {
        origin: 'https://untrusted.example',
        cookie: owner.cookie,
        'x-csrf-protection': '1',
      },
      403,
    ],
  ] as const) {
    const response = await f.app.inject({
      method: 'POST',
      url: previewUrl,
      headers,
      payload: target,
    });
    assert.equal(response.statusCode, status);
    assert.doesNotMatch(response.body, /previewToken|displayName|affected/);
  }
  for (const invalid of [childTarget('bad-id'), { ...target, extra: true }]) {
    assert.equal(
      (await f.call(owner, 'POST', previewUrl, invalid)).statusCode,
      400,
    );
  }
  const confirmation = { ...confirmChild(result), previewToken: 'bad-token' };
  assert.equal(
    (await f.call(owner, 'POST', confirmUrl, confirmation)).statusCode,
    400,
  );
  assert.equal(
    (await f.call(owner, 'GET', receiptUrl(child.id, 'child'))).statusCode,
    404,
  );
  assert.equal(
    (await f.call(owner, 'GET', `/api/children/${child.id}`)).statusCode,
    200,
  );
  assert.equal(
    (await f.pool.query('select 1 from data_deletion_operations')).rowCount,
    0,
  );
  assert.deepEqual(f.counts, { summaries: 0, answers: 0 });
});

test('T15 孩子档案原子清理：旧范围、回滚、并发重放和受保护的独立资料', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const other = await f.actor();
  const input = childInput();
  const created = await f.call(owner, 'POST', '/api/children', input);
  assert.equal(created.statusCode, 201, created.body);
  const child = created.json<Child>();
  const chat = await childChat(f, owner, child);
  const emptyChat = await childChat(f, owner, child);
  const sameName = await createChild(f, owner);
  const retainedChat = await childChat(f, owner, sameName);
  const temporary = await f.conversation(owner);
  const foreign = await childChat(f, other, await createChild(f, other));
  const source = (await f.run(owner, chat, f.payload(priorTopic))).events[0]!
    .runId;
  const memory = await saveMemory(f, owner, chat, source);
  const action = await saveAction(f, owner, source);
  const retainedSource = (await f.run(owner, retainedChat)).events[0]!.runId;
  const retainedAction = await saveAction(f, owner, retainedSource);
  const retainedMemory = await saveMemory(
    f,
    owner,
    retainedChat,
    retainedSource,
  );
  await f.pool.query(
    `insert into conversation_backgrounds (owner_id, conversation_id, version, subject_name, age, started_at)
     select owner_id, id, version, subject_name, age, created_at from conversations where id = $1`,
    [chat],
  );
  await f.pool.query(
    'insert into run_knowledge (run_id, invalidated_at) values ($1, now()) on conflict do nothing',
    [source],
  );
  const stale = await previewChild(f, owner, child.id);
  const changedChat = randomUUID();
  const blocker = await f.pool.connect();
  let staleConfirm: ReturnType<typeof f.call>;

  try {
    await blocker.query('begin');
    await blocker.query('select id from profiles where id = $1 for update', [
      child.id,
    ]);
    const [backend] = (
      await blocker.query<{ pid: number }>('select pg_backend_pid() as pid')
    ).rows;
    assert.ok(backend);
    staleConfirm = f.call(owner, 'POST', confirmUrl, confirmChild(stale));
    const signal = AbortSignal.timeout(6000);
    while (
      !(
        await f.pool.query(
          `select 1 from pg_stat_activity where datname = current_database()
             and $1 = any(pg_blocking_pids(pid))`,
          [backend.pid],
        )
      ).rowCount
    )
      await delay(25, undefined, { signal });
    await blocker.query('update conversations set id = $2 where id = $1', [
      emptyChat,
      changedChat,
    ]);
    await blocker.query('commit');
  } finally {
    await blocker.query('rollback');
    blocker.release();
  }
  const fresh = await previewChild(f, owner, child.id);
  assert.deepEqual(fresh.affected, stale.affected);
  assert.equal((await staleConfirm).statusCode, 409);
  const expired = t.mock.method(Date, 'now', () => Date.parse(fresh.expiresAt));
  try {
    assert.equal(
      (await f.call(owner, 'POST', confirmUrl, confirmChild(fresh))).statusCode,
      409,
    );
  } finally {
    expired.mock.restore();
  }

  const plan = await previewChild(f, owner, child.id);
  const request = confirmChild(plan);
  const childReceiptUrl = receiptUrl(child.id, 'child');
  const countsBefore = { ...f.counts };
  assert.equal(
    (await f.call(other, 'POST', confirmUrl, request)).statusCode,
    409,
  );
  await f.pool.query(`
    create function stage_child_receipt() returns trigger language plpgsql as $$
    begin raise exception 'synthetic rollback'; end $$;
    create trigger stage_child_receipt before insert on data_deletion_operations
      for each row execute function stage_child_receipt();
  `);
  const failed = await f.call(owner, 'POST', confirmUrl, request);
  assert.equal(failed.statusCode, 500);
  assert.doesNotMatch(
    failed.body,
    /synthetic rollback|insert|deleted_child_create_operation_id/,
  );
  assert.equal((await f.call(owner, 'GET', childReceiptUrl)).statusCode, 404);
  assert.deepEqual(
    (await previewChild(f, owner, child.id)).affected,
    plan.affected,
  );
  assert.equal(
    (await f.call(owner, 'POST', '/api/children', input)).json().id,
    child.id,
  );

  const gate = 916202617;
  await f.pool.query(`
    create or replace function stage_child_receipt() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(${gate}); return new; end $$;
  `);
  const client = await f.pool.connect();
  await client.query('select pg_advisory_lock($1)', [gate]);
  const pending = f.call(owner, 'POST', confirmUrl, request);
  let duplicate: typeof pending | undefined;
  let competing: typeof pending | undefined;
  let oldChild: typeof pending | undefined;
  let oldSend: typeof pending | undefined;
  let oldEdit: typeof pending | undefined;
  let oldChat: typeof pending | undefined;
  const runPath = `/api/conversations/${chat}/runs`;

  try {
    const signal = AbortSignal.timeout(6000);
    while (
      !(
        await f.pool.query(
          "select 1 from pg_locks where locktype = 'advisory' and objid = $1::oid and not granted",
          [gate],
        )
      ).rowCount
    )
      await delay(25, undefined, { signal });
    assert.equal((await f.call(owner, 'GET', childReceiptUrl)).statusCode, 404);
    assert.equal(
      (await f.call(owner, 'GET', `/api/children/${child.id}`)).statusCode,
      200,
    );
    duplicate = f.call(owner, 'POST', confirmUrl, request);
    competing = f.call(owner, 'POST', confirmUrl, {
      ...request,
      operationId: randomUUID(),
    });
    oldChild = f.call(owner, 'POST', '/api/children', input);
    oldChat = f.call(owner, 'POST', '/api/conversations', {
      kind: 'child',
      childId: child.id,
      childVersion: child.version,
      question: priorTopic,
      operationId: randomUUID(),
    });
    oldSend = f.call(owner, 'POST', runPath, f.payload(priorTopic));
    oldEdit = f.call(owner, 'POST', runPath, {
      ...f.payload(priorTopic),
      replacesRunId: source,
      expectedHeadId: source,
    });
    assert.equal(
      await Promise.race([oldChild.then(() => true), delay(50, false)]),
      false,
    );
  } finally {
    await client.query('select pg_advisory_unlock($1)', [gate]);
    client.release();
  }

  const response = await pending;
  assert.equal(response.statusCode, 200, response.body);
  const recovered = await f.call(owner, 'GET', childReceiptUrl);
  assert.equal(recovered.statusCode, 200, recovered.body);
  assert.equal(recovered.headers['cache-control'], 'no-store');
  assert.deepEqual(recovered.json(), response.json());
  assert.deepEqual((await duplicate)?.json(), response.json());
  assert.equal((await competing)?.statusCode, 409);
  assert.equal((await oldChild)?.statusCode, 409);
  assert.equal((await oldChat)?.statusCode, 404);
  assert.equal((await oldSend)?.statusCode, 404);
  assert.equal((await oldEdit)?.statusCode, 404);
  assert.equal(
    (await f.call(owner, 'POST', '/api/children', input)).statusCode,
    409,
  );
  assert.equal((await f.call(other, 'GET', childReceiptUrl)).statusCode, 404);
  assert.equal(
    (await f.app.inject({ method: 'GET', url: childReceiptUrl })).statusCode,
    401,
  );
  assert.equal(
    (await f.call(owner, 'GET', receiptUrl(child.id))).statusCode,
    404,
  );
  assert.equal(
    (
      await f.call(owner, 'POST', confirmUrl, {
        ...request,
        previewToken: stale.previewToken,
      })
    ).statusCode,
    409,
  );
  assert.deepEqual(Object.keys(recovered.json()).sort(), [
    'affected',
    'completedAt',
    'operationId',
    'status',
    'targetId',
    'targetType',
  ]);
  assert.deepEqual(recovered.json().affected, plan.affected);
  assert.deepEqual(
    (
      await f.pool.query(
        'select deleted_child_create_operation_id from data_deletion_operations',
      )
    ).rows,
    [{ deleted_child_create_operation_id: input.operationId }],
  );
  for (const path of [
    `/api/children/${child.id}`,
    `/api/conversations/${chat}`,
    `/api/conversations/${chat}/messages`,
    `/api/conversations/${changedChat}`,
    `/api/runs/${source}`,
    `/api/actions/${action.id}`,
    `/api/memories/${memory.id}`,
  ])
    assert.equal((await f.call(owner, 'GET', path)).statusCode, 404, path);
  for (const path of [
    `/api/children/${sameName.id}`,
    `/api/conversations/${retainedChat}`,
    `/api/conversations/${temporary}`,
    `/api/actions/${retainedAction.id}`,
    `/api/memories/${retainedMemory.id}`,
  ])
    assert.equal((await f.call(owner, 'GET', path)).statusCode, 200, path);
  assert.equal(
    (await f.call(other, 'GET', `/api/conversations/${foreign}`)).statusCode,
    200,
  );
  assert.deepEqual(
    (
      await f.pool.query(
        `select
      (select count(*)::int from conversation_backgrounds where conversation_id = $1) as backgrounds,
      (select count(*)::int from run_knowledge where run_id = $2) as references,
      (select count(*)::int from action_operations where target_id = $3) as action_ops,
      (select count(*)::int from memory_operations where memory_id = $4) as memory_ops`,
        [chat, source, action.id, memory.id],
      )
    ).rows[0],
    { backgrounds: 0, references: 0, action_ops: 0, memory_ops: 0 },
  );
  assert.deepEqual(f.counts, countsBefore);
  assert.equal(
    (
      await f.call(owner, 'POST', '/api/children', {
        ...input,
        operationId: randomUUID(),
      })
    ).statusCode,
    201,
  );
  assert.equal(
    (await f.call(other, 'POST', '/api/children', input)).statusCode,
    201,
  );
});

test('T15 会话预览与确认：全部消息版本、来源图、独立资料与关联会话', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const other = await f.actor();
  const child = await createChild(f, owner);
  const sameName = await createChild(f, owner);
  const target = await childChat(f, owner, child);
  const linkedChat = await childChat(f, owner, child);
  const archivedChat = await childChat(f, owner, child);
  const independentChat = await childChat(f, owner, child);
  const otherChildChat = await childChat(f, owner, sameName);
  const foreignChat = await childChat(f, other, await createChild(f, other));
  const temporaryChat = await f.conversation(owner);
  await saveAction(
    f,
    owner,
    (await f.run(owner, temporaryChat)).events[0]!.runId,
  );

  const [old] = await f.seed(owner, target, ['编辑前的虚构原文']);
  assert.ok(old);
  await f.pool.query('update runs set superseded_at = now() where id = $1', [
    old.id,
  ]);
  const source = (await f.run(owner, target)).events[0]!.runId;
  const memory = await saveMemory(f, owner, target, source);
  const root = await saveAction(f, owner, source);
  const feedback = await f.app.inject({
    method: 'PUT',
    url: `/api/actions/${root.id}/feedback`,
    headers: { origin, 'x-csrf-protection': '1', cookie: owner.cookie },
    payload: {
      operationId: randomUUID(),
      expectedVersion: root.version,
      attempt: 'tried',
      helpfulness: 'helpful',
      reason: '虚构反馈保密标记',
    },
  });
  assert.equal(feedback.statusCode, 200, feedback.body);
  const attachMemory = {
    ...f.payload(),
    memoryContext: { memoryId: memory.id, expectedVersion: memory.version },
  };
  const linked = (await f.run(owner, linkedChat, attachMemory)).events[0]!
    .runId;
  const derived = await saveAction(f, owner, linked);
  const archived = (
    await f.run(owner, archivedChat, {
      ...attachMemory,
      operationId: randomUUID(),
    })
  ).events[0]!.runId;
  await saveAction(f, owner, archived);
  await f.pool.query('update runs set superseded_at = now() where id = $1', [
    archived,
  ]);

  // 模拟已保存的历史行动关系，用于验证直接引用之外的多层派生。
  const descendant = (await f.run(owner, linkedChat)).events[0]!.runId;
  await saveAction(f, owner, descendant);
  await f.pool.query(
    'update runs set action_context = $2, action_payload = $3 where id = $1',
    [
      descendant,
      {
        actionId: derived.id,
        expectedVersion: derived.version,
        excerpt: derived.steps,
        feedbackFields: [],
      },
      marker,
    ],
  );
  for (const [actor, chat] of [
    [owner, independentChat],
    [owner, otherChildChat],
    [other, foreignChat],
  ] as const) {
    const runId = (await f.run(actor, chat)).events[0]!.runId;
    await saveMemory(f, actor, chat, runId);
    await saveAction(f, actor, runId);
  }

  // 独立种入在途行，避免已结束的 HTTP 流仍有迟到的连接清理。
  await seedActiveRun(f, source, feedback.json<ActionCard>());
  const linkedActive = await seedActiveRun(f, linked);
  const archivedUnrelated = await seedActiveRun(f, archived);
  await f.pool.query(
    `insert into conversation_backgrounds (owner_id, conversation_id, version, subject_name, age, started_at)
     select owner_id, id, version, subject_name, age, created_at from conversations where id = $1`,
    [target],
  );
  await f.pool.query(
    'insert into run_knowledge (run_id, invalidated_at) values ($1, now()) on conflict do nothing',
    [old.id],
  );
  for (const [chat, runId, stale] of [
    [target, old.id, false],
    [linkedChat, linked, false],
    [archivedChat, archived, true],
  ] as const) {
    await f.pool.query(
      `insert into conversation_summaries (
         conversation_id, owner_id, mode, conversation_version, history_start_at, summary_revision,
         format_version, items, covered_through_at, covered_through_id, created_by_run_id
       ) select id, owner_id, 'google', version, history_start_at, summary_revision + $3,
         'user-excerpts-v1', $4, now(), $2, $2 from conversations where id = $1`,
      [
        chat,
        runId,
        stale ? 1 : 0,
        JSON.stringify([
          { sourceRunId: runId, kind: 'constraint', text: marker },
        ]),
      ],
    );
  }

  const snapshot = async () =>
    (
      await f.pool.query(`
    select
      (select jsonb_agg(p order by id) from profiles p) as profiles,
      (select jsonb_agg(c order by id) from conversations c) as chats,
      (select jsonb_agg(r order by id) from runs r) as runs,
      (select jsonb_agg(a order by id) from actions a) as actions,
      (select jsonb_agg(m order by id) from memories m) as memories,
      (select jsonb_agg(s order by conversation_id, mode) from conversation_summaries s) as summaries,
      (select jsonb_agg(b order by conversation_id, version) from conversation_backgrounds b) as backgrounds,
      (select jsonb_agg(k order by run_id) from run_knowledge k) as knowledge,
      (select jsonb_agg(o order by owner_id, operation_id) from action_operations o) as action_writes,
      (select jsonb_agg(o order by owner_id, operation_id) from memory_operations o) as memory_writes,
      (select count(*)::int from data_deletion_operations) as receipts
  `)
    ).rows[0];

  const before = await snapshot();
  const calls = { ...f.counts };
  const first = await preview(f, owner, target);
  assert.equal(first.conversation.kind, 'child');
  assert.equal(first.resetsChatContext, true);
  assert.doesNotMatch(
    JSON.stringify(first),
    /虚构反馈保密标记|编辑前的虚构原文|虚构长期偏好/,
  );
  assert.deepEqual(first.affected, {
    conversations: 1,
    resetConversations: 1,
    messages: 5,
    activeRuns: 2,
    summaries: 3,
    actions: 4,
    feedbacks: 1,
    memories: 1,
    backgrounds: 1,
    privateReferences: 1,
    attachments: 4,
  });
  const tokens = deletionPreviewTokens(tokenSecret);
  const childPlan = await previewChild(f, owner, child.id);
  assert.doesNotMatch(
    JSON.stringify(childPlan),
    /虚构反馈保密标记|编辑前的虚构原文|虚构长期偏好|observedOn/,
  );
  assert.deepEqual(childPlan.affected, {
    conversations: 4,
    messages: 15,
    activeRuns: 3,
    summaries: 3,
    actions: 5,
    feedbacks: 1,
    memories: 2,
    backgrounds: 1,
    privateReferences: 1,
    attachments: 4,
  });

  const childScope = (plan: ChildDeletionPreview) =>
    tokens.read(owner.id, childTarget(child.id), plan.previewToken)?.scope;

  assert.ok(childScope(childPlan));
  assert.equal(
    childScope(await previewChild(f, owner, child.id)),
    childScope(childPlan),
  );

  const readScope = ({ previewToken }: ConversationDeletionPreview) =>
    tokens.read(owner.id, targetFor(target), previewToken)?.scope;

  assert.ok(readScope(first));
  assert.equal(readScope(await preview(f, owner, target)), readScope(first));
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(f.counts, calls);
  assert.equal(
    (await f.call(owner, 'GET', receiptUrl(target))).statusCode,
    404,
  );

  // 同一关系计数下，新版本也必须产生新的范围指纹。
  const edited = await f.app.inject({
    method: 'PUT',
    url: `/api/actions/${root.id}/feedback`,
    headers: { origin, 'x-csrf-protection': '1', cookie: owner.cookie },
    payload: {
      operationId: randomUUID(),
      expectedVersion: feedback.json<ActionCard>().version,
      attempt: 'tried',
      helpfulness: 'helpful',
      reason: '更新后仍有一条反馈',
    },
  });
  assert.equal(edited.statusCode, 200, edited.body);
  const next = await preview(f, owner, target);
  assert.deepEqual(next.affected, first.affected);
  assert.notEqual(readScope(next), readScope(first));
  const updatedChildPlan = await previewChild(f, owner, child.id);
  assert.deepEqual(updatedChildPlan.affected, childPlan.affected);
  assert.notEqual(childScope(updatedChildPlan), childScope(childPlan));
  assert.deepEqual(f.counts, calls);

  const addedHistoryId = randomUUID();
  await f.pool.query(
    `insert into runs (
       id, owner_id, conversation_id, origin_session_id, operation_id, request_hash, conversation_version,
       context_version, scenario, input_text, mode, project, model, status, reason, deadline
     ) select $2, owner_id, conversation_id, origin_session_id, $3, request_hash, conversation_version,
       context_version, scenario, '新增的独立轮次', mode, project, model, 'cancelled', 'USER_CANCELLED', deadline
       from runs where id = $1`,
    [linked, addedHistoryId, randomUUID()],
  );
  const changedHistory = await preview(f, owner, target);
  assert.deepEqual(changedHistory.affected, next.affected);
  assert.notEqual(readScope(changedHistory), readScope(next));
  assert.deepEqual(f.counts, calls);

  const preConfirm = await snapshot();
  for (const old of [first, next]) {
    const stale = await f.call(owner, 'POST', confirmUrl, confirmRequest(old));
    assert.equal(stale.statusCode, 409);
  }
  assert.deepEqual(await snapshot(), preConfirm);

  await f.pool.query('update runs set id = $2 where id = $1', [
    addedHistoryId,
    randomUUID(),
  ]);
  const sameCount = await preview(f, owner, target);
  assert.deepEqual(sameCount.affected, changedHistory.affected);
  assert.equal(
    (await f.call(owner, 'POST', confirmUrl, confirmRequest(changedHistory)))
      .statusCode,
    409,
  );
  const replacement = randomUUID();
  await f.pool.query('update runs set id = $2 where id = $1', [
    archivedUnrelated,
    replacement,
  ]);
  assert.equal(
    (await f.call(owner, 'POST', confirmUrl, confirmRequest(sameCount)))
      .statusCode,
    200,
    '只更换未被纳入范围的运行不影响确认',
  );
  const after = await snapshot();
  for (const row of preConfirm.chats) {
    const saved = after.chats.find(
      (chat: { id: string }) => chat.id === row.id,
    );
    if (row.id === target) assert.equal(saved, undefined);
    else if (row.id === linkedChat) {
      assert.equal(saved.version, row.version + 1);
      assert.equal(saved.deletion_reset_version, saved.version);
      assert.equal(saved.summary_revision, row.summary_revision + 1);
      assert.ok(saved.history_start_at > row.history_start_at);
    } else assert.deepEqual(saved, row);
  }
  const deleted = new Set([root.id, derived.id]);
  const expectedRemainingActions = preConfirm.actions.filter(
    (card: { id: string; conversation_id: string }) =>
      !deleted.has(card.id) &&
      card.conversation_id !== archivedChat &&
      card.conversation_id !== linkedChat,
  );
  assert.deepEqual(after.actions, expectedRemainingActions);
  assert.deepEqual(
    after.action_writes,
    preConfirm.action_writes.filter((write: { target_id: string }) =>
      expectedRemainingActions.some(
        (card: { id: string }) => card.id === write.target_id,
      ),
    ),
  );
  assert.deepEqual(
    after.memories,
    preConfirm.memories.filter((item: Memory) => item.id !== memory.id),
  );
  assert.deepEqual(
    after.memory_writes,
    preConfirm.memory_writes.filter(
      (write: { memory_id: string }) => write.memory_id !== memory.id,
    ),
  );
  assert.equal(after.summaries, null);
  assert.equal(after.backgrounds, null);
  assert.equal(after.knowledge, null);
  assert.equal(after.receipts, 1);
  assert.ok(
    after.runs.every(
      (run: { conversation_id: string }) => run.conversation_id !== target,
    ),
  );
  for (const id of [linked, archived, descendant, linkedActive, replacement]) {
    const row = after.runs.find((run: { id: string }) => run.id === id);
    assert.ok(row);
    assert.equal(row.action_context, null);
    assert.equal(row.action_payload, null);
    assert.equal(row.memory_context, null);
    if (id === linked || id === archived)
      assert.equal(row.memory_history_excluded, true);
    if (id === linkedActive) {
      assert.equal(row.status, 'rejected');
      assert.equal(row.reason, 'CONTEXT_CHANGED');
    }
    if (id === replacement) assert.equal(row.status, 'streaming');
  }
  assert.equal(
    (await f.call(owner, 'GET', `/api/children/${child.id}`)).statusCode,
    200,
  );
  assert.equal(
    (await f.call(owner, 'GET', `/api/runs/${linked}`)).json().status,
    'completed',
  );
  assert.equal(
    (await f.call(owner, 'GET', `/api/runs/${linked}/action-draft`)).statusCode,
    409,
  );
  assert.deepEqual(f.counts, calls);
});

test('T15 会话清理和回执同事务：回滚、并发确认及旧发送入口关闭', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const other = await f.actor();
  const target = await f.conversation(owner);
  const run = (await f.run(owner, target)).events[0]!.runId;
  const plan = await preview(f, owner, target);
  const confirmation = confirmRequest(plan);
  const counts = { ...f.counts };
  const [before] = (
    await f.pool.query('select to_jsonb(r) as row from runs r where id = $1', [
      run,
    ])
  ).rows;
  const tokens = deletionPreviewTokens(tokenSecret);
  const scope = tokens.read(
    owner.id,
    targetFor(target),
    plan.previewToken,
  )!.scope;
  const oldClock = t.mock.method(
    Date,
    'now',
    () => Date.parse(plan.expiresAt) - 20 * 60_000,
  );
  const expired = tokens.issue(owner.id, targetFor(target), scope).previewToken;
  oldClock.mock.restore();
  const tooLate = await f.call(owner, 'POST', confirmUrl, {
    ...confirmation,
    previewToken: expired,
  });
  assert.equal(tooLate.statusCode, 409);

  await f.pool.query(`
    create function stage_conversation_receipt() returns trigger language plpgsql as $$
    begin raise exception 'fixture rolled back'; end $$;
    create trigger stage_conversation_receipt before insert on data_deletion_operations
    for each row execute function stage_conversation_receipt()`);
  const failed = await f.call(owner, 'POST', confirmUrl, confirmation);
  assert.equal(failed.statusCode, 500);
  assert.doesNotMatch(failed.body, /fixture rolled back/);
  assert.equal(
    (await f.call(owner, 'GET', receiptUrl(target))).statusCode,
    404,
  );
  assert.equal(
    (await f.call(owner, 'GET', `/api/conversations/${target}`)).statusCode,
    200,
  );
  assert.deepEqual(
    (
      await f.pool.query(
        'select to_jsonb(r) as row from runs r where id = $1',
        [run],
      )
    ).rows[0],
    before,
  );

  const gate = 916202605;
  await f.pool.query(`
    create or replace function stage_conversation_receipt() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(${gate}); return new; end $$`);
  const client = await f.pool.connect();
  await client.query('select pg_advisory_lock($1)', [gate]);
  const pending = f.call(owner, 'POST', confirmUrl, confirmation);
  let duplicate: typeof pending | undefined;
  let competing: typeof pending | undefined;
  let staleSend: typeof pending | undefined;
  let staleEdit: typeof pending | undefined;
  const runPath = `/api/conversations/${target}/runs`;
  try {
    const signal = AbortSignal.timeout(6000);
    while (
      !(
        await f.pool.query(
          "select 1 from pg_locks where locktype = 'advisory' and objid = $1::oid and not granted",
          [gate],
        )
      ).rowCount
    )
      await delay(25, undefined, { signal });
    assert.equal(
      (await f.call(owner, 'GET', receiptUrl(target))).statusCode,
      404,
    );
    assert.equal(
      (await f.call(owner, 'GET', `/api/conversations/${target}`)).statusCode,
      200,
    );
    duplicate = f.call(owner, 'POST', confirmUrl, confirmation);
    competing = f.call(owner, 'POST', confirmUrl, {
      ...confirmation,
      operationId: randomUUID(),
    });
    staleSend = f.call(
      owner,
      'POST',
      runPath,
      f.payload('不应经过模型的旧会话发送'),
    );
    staleEdit = f.call(owner, 'POST', runPath, {
      ...f.payload('不应恢复的旧版本编辑'),
      replacesRunId: run,
      expectedHeadId: run,
    });
    assert.equal(
      await Promise.race([staleSend.then(() => true), delay(50, false)]),
      false,
    );
  } finally {
    await client.query('select pg_advisory_unlock($1)', [gate]);
    client.release();
  }
  // 模拟确认响应未被客户端读取，只按目标恢复实际结果。
  assert.equal((await pending).statusCode, 200);
  const recovered = await f.call(owner, 'GET', receiptUrl(target));
  assert.equal(recovered.statusCode, 200);
  const receipt = recovered.json<DataDeletionReceipt>();
  assert.equal(receipt.operationId, confirmation.operationId);
  assert.deepEqual(receipt.affected, plan.affected);
  assert.deepEqual((await duplicate)?.json(), receipt);
  assert.equal((await competing)?.statusCode, 409);
  assert.equal((await staleSend)?.statusCode, 404);
  assert.equal((await staleEdit)?.statusCode, 404);
  assert.equal(
    (
      await f.call(owner, 'POST', confirmUrl, {
        ...confirmation,
        targetId: randomUUID(),
      })
    ).statusCode,
    409,
  );
  assert.equal(
    (await f.pool.query('select 1 from data_deletion_operations')).rowCount,
    1,
  );
  for (const path of [
    `/api/conversations/${target}`,
    `/api/conversations/${target}/messages`,
    `/api/conversations/${target}/messages/versions`,
    `/api/conversations/${target}/runs/latest`,
    `/api/runs/${run}`,
    `/api/runs/${run}/action-draft`,
  ])
    assert.equal((await f.call(owner, 'GET', path)).statusCode, 404, path);
  assert.equal(
    (await f.call(owner, 'POST', `/api/runs/${run}/cancel`, {})).statusCode,
    404,
  );
  assert.doesNotMatch(
    (await f.call(owner, 'GET', '/api/conversations')).body,
    new RegExp(target),
  );
  assert.equal(
    (await f.call(other, 'GET', receiptUrl(target))).statusCode,
    404,
  );
  assert.deepEqual(f.counts, counts);
  assert.equal(
    (await f.call(owner, 'POST', '/api/auth/sign-out', {})).statusCode,
    200,
  );
  assert.equal(
    (await f.call(owner, 'GET', receiptUrl(target))).statusCode,
    401,
  );
});

test('T15 会话确认：等待运行锁后重算范围，锁超时可安全重试', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const target = await f.conversation(owner);
  const [source] = await f.seed(owner, target, [priorTopic]);
  const active = await seedActiveRun(f, source!.id);
  const input = confirmRequest(await preview(f, owner, target));

  const blocker = await f.pool.connect();
  try {
    await blocker.query('begin');
    await blocker.query('select id from runs where id = $1 for update', [
      active,
    ]);
    const [backend] = (await blocker.query('select pg_backend_pid() as pid'))
      .rows;
    const started = f.call(owner, 'POST', confirmUrl, input);
    const wait = AbortSignal.timeout(5000);
    while (
      !(
        await f.pool.query(
          'select pid from pg_stat_activity where $1::int = any(pg_blocking_pids(pid))',
          [backend.pid],
        )
      ).rowCount
    )
      await delay(20, undefined, { signal: wait });
    await blocker.query(
      "update runs set status = 'cancelled', reason = 'USER_CANCELLED' where id = $1",
      [active],
    );
    await blocker.query('commit');
    const response = await started;
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(
      (await f.call(owner, 'GET', receiptUrl(target))).statusCode,
      404,
    );

    const fresh = confirmRequest(await preview(f, owner, target));
    await blocker.query('begin');
    await blocker.query('select id from runs where id = $1 for update', [
      active,
    ]);
    const overdue = await f.call(owner, 'POST', confirmUrl, fresh);
    assert.equal(overdue.statusCode, 500, overdue.body);
    assert.doesNotMatch(overdue.body, /timeout|select|statement|runs/);
    assert.equal(
      (await f.call(owner, 'GET', receiptUrl(target))).statusCode,
      404,
    );
    assert.equal(
      (await f.call(owner, 'GET', `/api/conversations/${target}`)).statusCode,
      200,
    );
    await blocker.query('commit');

    const retried = await f.call(owner, 'POST', confirmUrl, fresh);
    assert.equal(retried.statusCode, 200, retried.body);
    assert.deepEqual(
      (await f.call(owner, 'GET', receiptUrl(target))).json(),
      retried.json(),
    );
    assert.deepEqual(f.counts, { summaries: 0, answers: 0 });
  } finally {
    await blocker.query('rollback');
    blocker.release();
  }
});

for (const stage of ['answer', 'summary'] as const) {
  test(`T15 会话清理中断等待中的${stage === 'answer' ? '目标回答' : '保留会话摘要'}`, async (t) => {
    const f = await createContextApp(t);
    const owner = await f.actor();
    const child = await createChild(f, owner);
    const target = await childChat(f, owner, child);
    const survivor = await childChat(f, owner, child);
    const [source] = await f.seed(owner, target, [priorTopic]);
    const memory = await saveMemory(f, owner, target, source!.id);
    const memoryContext = {
      memoryId: memory.id,
      expectedVersion: memory.version,
    };
    const previous = await f.run(owner, survivor, {
      ...f.payload(priorTopic),
      memoryContext,
    });
    const linkedRun = previous.events[0]!.runId;
    assert.ok(previous.events.some((event) => event.type === 'answer.final'));
    assert.match(
      JSON.stringify(f.bodies),
      /本轮的记忆|本轮的长期记忆|虚构长期偏好/,
    );
    if (stage === 'summary')
      await f.seed(
        owner,
        survivor,
        Array.from({ length: 7 }, (_, i) => `重置前较早的约束 ${i}`),
      );
    const runningChat = stage === 'answer' ? target : survivor;
    const entered = f.hold(stage);
    const pending = f.run(owner, runningChat, f.payload('旧运行等待中的问题'));
    try {
      await Promise.race([
        entered,
        pending.then(() => assert.fail('需要先进入受控上游')),
        delay(5000, false, { ref: false }).then(() =>
          assert.fail('等待受控上游超时'),
        ),
      ]);
      const plan = await preview(f, owner, target);
      assert.equal(plan.affected.activeRuns, 1);
      assert.equal(plan.affected.resetConversations, 1);
      const before = { ...f.counts };
      const confirmation = await f.call(
        owner,
        'POST',
        confirmUrl,
        confirmRequest(plan),
      );
      assert.equal(confirmation.statusCode, 200, confirmation.body);
      assert.deepEqual(f.counts, before);
    } finally {
      f.behavior('normal');
      f.release();
    }
    const { events } = await pending;
    assert.ok(
      events.some(
        (event) =>
          event.type === 'run.ended' &&
          event.status === 'rejected' &&
          event.reason === 'CONTEXT_CHANGED',
      ),
    );
    assert.ok(!events.some((event) => event.type === 'answer.final'));
    assert.equal(
      (
        await f.pool.query(
          'select 1 from conversation_summaries where conversation_id = $1',
          [survivor],
        )
      ).rowCount,
      0,
    );
    const history = await f.call(
      owner,
      'GET',
      `/api/conversations/${survivor}/messages`,
    );
    const recorded = history
      .json()
      .items.find((item: { id: string }) => item.id === linkedRun);
    assert.ok(recorded.result);
    assert.equal(recorded.background.readOnly, true);
    assert.equal(
      (await f.call(owner, 'GET', `/api/memories/${memory.id}`)).statusCode,
      404,
    );

    const withStaleMemory = await f.call(
      owner,
      'POST',
      `/api/conversations/${survivor}/runs`,
      {
        ...f.payload('旧附件一并被拒绝'),
        expectedVersion: 2,
        memoryContext,
      },
    );
    assert.equal(withStaleMemory.statusCode, 404);

    f.bodies.length = 0;
    const after = { ...f.counts };
    const turns = stage === 'summary' ? 8 : 1;
    for (let index = 1; index <= turns; index++) {
      const fresh = await f.run(owner, survivor, {
        ...f.payload(`新会话背景第 ${index} 轮，讨论不同的图画。`),
        expectedVersion: 2,
      });
      assert.ok(fresh.events.some((event) => event.type === 'answer.final'));
    }
    assert.equal(f.counts.answers - after.answers, turns);
    assert.equal(
      f.counts.summaries - after.summaries,
      stage === 'summary' ? 1 : 0,
    );
    assert.doesNotMatch(
      JSON.stringify(f.bodies),
      /旧会话独有话题|虚构长期偏好|重置前较早的约束|旧运行等待中的问题/,
    );
    assert.match(JSON.stringify(f.bodies), /新会话背景第 1 轮/);
  });
}

for (const audience of [
  '删除目标会话',
  '保留会话旧版本',
  '删除孩子档案',
] as const) {
  test(`T15 删除撤回缓冲的成功事件（${audience}）`, async (t) => {
    const archived = audience === '保留会话旧版本';
    const f = await createContextApp(t);
    const owner = await f.actor();
    const child = await createChild(f, owner);
    const target = await childChat(f, owner, child);
    const chat = archived ? await childChat(f, owner, child) : target;
    const [source] = await f.seed(owner, target, [priorTopic]);
    const memory = await saveMemory(f, owner, target, source!.id);
    const repository = runRepository(f.db, f.config);
    const runner = createRunner(repository, {
      async *generate() {
        yield { delta: '缓冲中的虚构晚到正文。' };
      },
    });
    t.after(() => runner.close());
    const [session] = (
      await f.pool.query('select id from session where user_id = $1', [
        owner.id,
      ])
    ).rows;
    const { row } = await repository.create(owner.id, session.id, chat, {
      ...f.payload(),
      memoryContext: { memoryId: memory.id, expectedVersion: memory.version },
    });
    const stream = runner.stream(row);
    try {
      let item = await stream.next();
      while (
        !item.done &&
        !readFrames(item.value).some((event) =>
          archived
            ? event.type === 'answer.final'
            : event.type === 'run.activity' &&
              event.activity.kind === 'generating' &&
              event.activity.status === 'succeeded',
        )
      )
        item = await stream.next();
      assert.equal(item.done, false);
      assert.equal(
        (await repository.get(owner.id, row.id)).status,
        'completed',
      );
      if (archived)
        await f.pool.query(
          'update conversations set version = version + 1 where id = $1',
          [chat],
        );
      const deletion =
        audience === '删除孩子档案'
          ? confirmChild(await previewChild(f, owner, child.id))
          : confirmRequest(await preview(f, owner, target));
      const response = await f.call(owner, 'POST', confirmUrl, deletion);
      assert.equal(response.statusCode, 200, response.body);
      const late = [];
      for await (const part of stream) late.push(...readFrames(part));
      assert.ok(!late.some((event) => event.type === 'answer.final'));
      assert.ok(
        late.some(
          (event) =>
            event.type === 'answer.retract' &&
            event.reason === 'CONTEXT_CHANGED',
        ),
      );
      assert.ok(
        late.some(
          (event) => event.type === 'run.ended' && event.status === 'rejected',
        ),
      );
      const persisted = await f.call(owner, 'GET', `/api/runs/${row.id}`);
      if (archived) {
        assert.equal(persisted.json().status, 'completed');
        assert.ok(persisted.json().result);
        const [version] = (
          await f.pool.query(
            'select version, deletion_reset_version from conversations where id = $1',
            [chat],
          )
        ).rows;
        assert.deepEqual(version, { version: 2, deletion_reset_version: 1 });
      } else assert.equal(persisted.statusCode, 404);
    } finally {
      await stream.return(undefined);
    }
  });
}

for (const stage of ['answer', 'summary'] as const) {
  test(`T15 档案删除中断等待中的${stage === 'answer' ? '回答' : '摘要'}`, async (t) => {
    const f = await createContextApp(t);
    const owner = await f.actor();
    const child = await createChild(f, owner);
    const target = await childChat(f, owner, child);
    const survivor = await childChat(f, owner, await createChild(f, owner));
    const history = Array.from(
      { length: 7 },
      (_, index) => `${priorTopic}${index}`,
    );
    const [source] = await f.seed(owner, target, history);
    const memory = await saveMemory(f, owner, target, source!.id);
    if (stage === 'summary')
      await f.seed(
        owner,
        survivor,
        Array.from({ length: 7 }, (_, index) => `新会话独有约束${index}`),
      );

    const entered = f.hold(stage);
    const pending = f.run(owner, target, f.payload('等待删除前的私有提问'));
    try {
      await Promise.race([
        entered,
        pending.then(() => assert.fail('需要先进入受控上游')),
        delay(5000, false, { ref: false }).then(() =>
          assert.fail('等待受控上游超时'),
        ),
      ]);
      assert.match(JSON.stringify(f.bodies), /旧会话独有话题/);
      const plan = await previewChild(f, owner, child.id);
      assert.equal(plan.affected.activeRuns, 1);
      const before = { ...f.counts };
      const response = await f.call(
        owner,
        'POST',
        confirmUrl,
        confirmChild(plan),
      );
      assert.equal(response.statusCode, 200, response.body);
      assert.deepEqual(f.counts, before);
    } finally {
      f.behavior('normal');
      f.release();
    }
    const { events } = await pending;
    assert.ok(
      events.some(
        (event) =>
          event.type === 'run.ended' &&
          event.status === 'rejected' &&
          event.reason === 'CONTEXT_CHANGED',
      ),
    );
    assert.ok(!events.some((event) => event.type === 'answer.final'));
    assert.equal(
      (
        await f.pool.query(
          'select 1 from conversation_summaries where conversation_id = $1',
          [target],
        )
      ).rowCount,
      0,
    );
    assert.equal(
      (
        await f.pool.query('select 1 from runs where conversation_id = $1', [
          target,
        ])
      ).rowCount,
      0,
    );

    f.bodies.length = 0;
    const stale = await f.call(
      owner,
      'POST',
      `/api/conversations/${survivor}/runs`,
      {
        ...f.payload(),
        memoryContext: { memoryId: memory.id, expectedVersion: memory.version },
      },
    );
    assert.equal(stale.statusCode, 404);
    assert.deepEqual(f.bodies, []);
    const next = await f.run(
      owner,
      survivor,
      f.payload('新会话如何一起画画？'),
    );
    assert.ok(next.events.some((event) => event.type === 'answer.final'));
    assert.equal(f.bodies.length, stage === 'summary' ? 2 : 1);
    assert.doesNotMatch(
      JSON.stringify(f.bodies),
      /旧会话独有话题|虚构长期偏好|等待删除前的私有提问/,
    );
    assert.match(JSON.stringify(f.bodies), /新会话如何一起画画/);
  });
}

test('T15 档案删除后知识检索使用保留会话，且公开知识仍可引用', async (t) => {
  const queries: string[] = [];
  const generated: unknown[] = [];
  const card = approvedKnowledge(
    'CHILD-DELETION-READING',
    '共读时，邀请孩子说说画面。',
  );
  const f = await createContextApp(t, {
    knowledge: {
      minimumScore: 0.65,
      embed: async (query) => {
        queries.push(query);
        return testVector();
      },
      rerank: null,
    },
    transport: async (_url, init) => {
      generated.push(JSON.parse(String(init?.body)));
      return googleTextResponse(`${card.originalText}[cite:K1]`);
    },
  });
  await createKnowledgeRepository(f.db).import(card, 0);
  await createVectorRepository(f.db).index(
    card.sourceId,
    manifestHash(card),
    knowledgeEmbeddingProfile,
    [testVector()],
  );
  const owner = await f.actor();
  const child = await createChild(f, owner);
  const target = await childChat(f, owner, child);
  const survivor = await childChat(f, owner, await createChild(f, owner));
  const old = await f.run(owner, target, f.payload(priorTopic));
  assert.ok(old.events.some((event) => event.type === 'answer.final'));
  assert.ok(queries.some((query) => query.includes('旧会话独有话题')));
  queries.length = 0;
  generated.length = 0;

  const response = await f.call(
    owner,
    'POST',
    confirmUrl,
    confirmChild(await previewChild(f, owner, child.id)),
  );
  assert.equal(response.statusCode, 200, response.body);
  const short = await f.run(owner, survivor, f.payload('那怎么办？'));
  assert.ok(
    short.events.some(
      (event) =>
        event.type === 'run.ended' &&
        event.reason === 'KNOWLEDGE_NEEDS_CONTEXT',
    ),
  );
  assert.deepEqual(queries, []);
  assert.deepEqual(generated, []);
  const next = await f.run(owner, survivor, f.payload('今天怎样一起看图画？'));
  assert.ok(next.events.some((event) => event.type === 'answer.final'));
  assert.deepEqual(queries, ['今天怎样一起看图画?']);
  assert.equal(generated.length, 1);
  assert.doesNotMatch(JSON.stringify(generated), /旧会话独有话题/);
  assert.equal(
    (await f.call(owner, 'GET', `/api/runs/${next.events[0]!.runId}`)).json()
      .references.length,
    1,
  );
});

test('T15 会话清理后有限知识追问不外发旧主题，公开依据仍可回看', async (t) => {
  const queries: string[] = [];
  const generated: unknown[] = [];
  const card = approvedKnowledge(
    'CONVERSATION-DELETION-READING',
    '共读时，邀请孩子说说画面。',
  );
  const f = await createContextApp(t, {
    knowledge: {
      minimumScore: 0.65,
      embed: async (query) => {
        queries.push(query);
        return testVector();
      },
      rerank: null,
    },
    transport: async (_url, init) => {
      generated.push(JSON.parse(String(init?.body)));
      return googleTextResponse(`${card.originalText}[cite:K1]`);
    },
  });
  await createKnowledgeRepository(f.db).import(card, 0);
  await createVectorRepository(f.db).index(
    card.sourceId,
    manifestHash(card),
    knowledgeEmbeddingProfile,
    [testVector()],
  );
  const owner = await f.actor();
  const child = await createChild(f, owner);
  const target = await childChat(f, owner, child);
  const survivor = await childChat(f, owner, child);
  const [source] = await f.seed(owner, target, [priorTopic]);
  const memory = await saveMemory(f, owner, target, source!.id);
  const anchor = (await f.run(owner, survivor, f.payload(priorTopic)))
    .events[0]!.runId;
  const linked = (
    await f.run(owner, survivor, {
      ...f.payload('读图画的时候我该怎么引导？'),
      memoryContext: { memoryId: memory.id, expectedVersion: memory.version },
    })
  ).events[0]!.runId;
  const base = (await f.call(owner, 'GET', `/api/runs/${anchor}`)).json();
  assert.equal(base.result.answerType, 'knowledge-chat');
  assert.equal(base.references.length, 1);
  assert.equal(
    (await f.call(owner, 'GET', `/api/runs/${linked}`)).json().references
      .length,
    1,
  );
  assert.ok(queries.some((query) => query.includes('旧会话独有话题')));
  assert.match(JSON.stringify(generated), /虚构长期偏好/);

  queries.length = 0;
  generated.length = 0;
  const plan = await preview(f, owner, target);
  const confirmation = await f.call(
    owner,
    'POST',
    confirmUrl,
    confirmRequest(plan),
  );
  assert.equal(confirmation.statusCode, 200, confirmation.body);
  const short = await f.run(owner, survivor, {
    ...f.payload('那怎么办？'),
    expectedVersion: 2,
  });
  assert.ok(
    short.events.some(
      (event) =>
        event.type === 'run.ended' &&
        event.reason === 'KNOWLEDGE_NEEDS_CONTEXT',
    ),
  );
  assert.deepEqual(queries, []);
  assert.deepEqual(generated, []);
  const historical = (await f.call(owner, 'GET', `/api/runs/${anchor}`)).json();
  assert.deepEqual(historical.result, base.result);
  assert.deepEqual(historical.references, base.references);
  const next = await f.run(owner, survivor, {
    ...f.payload('今天怎样一起看图画？'),
    expectedVersion: 2,
  });
  assert.ok(next.events.some((event) => event.type === 'answer.final'));
  assert.deepEqual(queries, ['今天怎样一起看图画?']);
  assert.equal(generated.length, 1);
  assert.doesNotMatch(JSON.stringify(generated), /旧会话独有话题|虚构长期偏好/);
});
