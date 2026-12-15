import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  todayInShanghai,
  type ActionCard,
  type ConversationDeletionPreview,
  type Memory,
} from '@parenting/contracts';
import { deletionPreviewTokens } from '../src/data-deletions/preview-token.js';
import { createContextApp, type ContextActor } from './helpers/context-app.js';

process.env.KNOWLEDGE_ENABLED = 'false';

type Fixture = Awaited<ReturnType<typeof createContextApp>>;
type Child = { id: string; version: number };
const previewUrl = '/api/data-deletions/preview';
const confirmUrl = '/api/data-deletions/confirm';
const origin = 'http://127.0.0.1:5173';
const marker = '虚构长期偏好：一起读十分钟。';
const tokenSecret = 'synthetic-context-secret-at-least-32-characters';

const targetFor = (targetId: string) => ({
  targetType: 'conversation' as const,
  targetId,
});

const receiptUrl = (targetId: string, targetType = 'conversation') =>
  `/api/data-deletions/receipts?targetType=${targetType}&targetId=${targetId}`;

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

async function createChild(f: Fixture, owner: ContextActor) {
  const response = await f.call(owner, 'POST', '/api/children', {
    operationId: randomUUID(),
    displayName: '同名虚构孩子',
    age: { kind: 'manual', months: 48, observedOn: todayInShanghai() },
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<Child>();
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

  const confirmation = {
    ...target,
    previewToken: result.previewToken,
    operationId: randomUUID(),
  };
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
    { ...target, targetType: 'child' },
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
    (await f.call(owner, 'POST', confirmUrl, confirmation)).statusCode,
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

  // 第 1 组独立验证已提交回执的契约，实际清理与同事务写入由第 2 组验收。
  const deletedId = randomUUID();
  const receipt = {
    ...targetFor(deletedId),
    operationId: randomUUID(),
    status: 'completed',
    completedAt: new Date().toISOString(),
    affected: result.affected,
  };
  await f.pool.query(
    'insert into data_deletion_operations (owner_id, operation_id, request_hash, receipt) values ($1, $2, $3, $4)',
    [owner.id, receipt.operationId, 'synthetic-receipt-contract', receipt],
  );
  const recovered = await f.call(owner, 'GET', receiptUrl(deletedId));
  assert.equal(recovered.statusCode, 200, recovered.body);
  assert.equal(recovered.headers['cache-control'], 'no-store');
  assert.deepEqual(recovered.json(), receipt);
  assert.equal(
    (await f.call(other, 'GET', receiptUrl(deletedId))).statusCode,
    404,
  );
  assert.equal(
    (await f.call(owner, 'GET', receiptUrl(deletedId, 'action'))).statusCode,
    404,
  );
  assert.deepEqual(f.counts, { summaries: 0, answers: 0 });
});

test('T15 会话只读预览：全部消息版本、来源图、独立资料与关联会话', async (t) => {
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
  const attachedTarget = (
    await f.run(owner, target, {
      ...f.payload(),
      actionContext: {
        actionId: root.id,
        expectedVersion: feedback.json<ActionCard>().version,
        excerpt: root.steps,
        feedbackFields: [],
      },
    })
  ).events[0]!.runId;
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

  const linkedActive = (await f.run(owner, linkedChat)).events[0]!.runId;
  const archivedUnrelated = (await f.run(owner, archivedChat)).events[0]!.runId;
  await f.pool.query(
    "update runs set status = 'streaming', reason = null, result = null where id = any($1::text[])",
    [[attachedTarget, linkedActive, archivedUnrelated]],
  );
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
  assert.deepEqual(f.counts, calls);

  await f.pool.query(
    `insert into runs (
       id, owner_id, conversation_id, origin_session_id, operation_id, request_hash, conversation_version,
       context_version, scenario, input_text, mode, project, model, status, reason, deadline
     ) select $2, owner_id, conversation_id, origin_session_id, $3, request_hash, conversation_version,
       context_version, scenario, '新增的独立轮次', mode, project, model, 'cancelled', 'USER_CANCELLED', deadline
       from runs where id = $1`,
    [linked, randomUUID(), randomUUID()],
  );
  const changedHistory = await preview(f, owner, target);
  assert.deepEqual(changedHistory.affected, next.affected);
  assert.notEqual(readScope(changedHistory), readScope(next));
  assert.deepEqual(f.counts, calls);
});
