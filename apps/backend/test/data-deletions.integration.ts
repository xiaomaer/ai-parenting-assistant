import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import {
  todayInShanghai,
  type ActionDeletionPreview,
  type DataDeletionReceipt,
  type Memory,
  type MemoryDeletionPreview,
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
const marker = '虚构待删除记忆：亲子共读最多十分钟。';
const previewUrl = '/api/data-deletions/preview';
const confirmUrl = '/api/data-deletions/confirm';

const actionReceiptUrl = (id: string) =>
  `/api/data-deletions/receipts?targetType=action&targetId=${id}`;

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
  text = marker,
) {
  const response = await f.call(owner, 'POST', '/api/memories', {
    operationId: randomUUID(),
    source: { conversationId, runId },
    text,
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<Memory>();
}

async function saveAction(
  f: Fixture,
  owner: ContextActor,
  runId: string,
  steps?: string,
) {
  const draft = await f.call(owner, 'GET', `/api/runs/${runId}/action-draft`);
  assert.equal(draft.statusCode, 200, draft.body);
  const saved = await f.call(owner, 'POST', '/api/actions', {
    operationId: randomUUID(),
    source: draft.json().source,
    title: '虚构行动',
    steps: steps ?? draft.json().steps,
    conditions: '',
  });
  assert.equal(saved.statusCode, 201, saved.body);
  return saved.json<{ id: string; version: number; steps: string }>();
}

async function preview(f: Fixture, owner: ContextActor, targetId: string) {
  const response = await f.call(owner, 'POST', previewUrl, {
    targetType: 'memory',
    targetId,
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers['cache-control'], 'no-store');
  const result = response.json<MemoryDeletionPreview>();
  return {
    result,
    input: {
      targetType: 'memory' as const,
      targetId,
      operationId: randomUUID(),
      previewToken: result.previewToken,
    },
  };
}

async function previewAction(
  f: Fixture,
  owner: ContextActor,
  targetId: string,
) {
  const target = { targetType: 'action' as const, targetId };
  const response = await f.call(owner, 'POST', previewUrl, target);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers['cache-control'], 'no-store');
  const result = response.json<ActionDeletionPreview>();
  return {
    result,
    input: {
      ...target,
      operationId: randomUUID(),
      previewToken: result.previewToken,
    },
  };
}

test('T15 行动删除预览：临时对象、同源卡片、账号边界及取消零写入', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const other = await f.actor();
  const conversation = await f.conversation(owner);
  const source = (await f.run(owner, conversation)).events[0]!.runId;
  const action = await saveAction(f, owner, source);
  const independent = await saveAction(f, owner, source);
  const feedback = await f.app.inject({
    method: 'PUT',
    url: `/api/actions/${action.id}/feedback`,
    headers: {
      origin: 'http://127.0.0.1:5173',
      'x-csrf-protection': '1',
      cookie: owner.cookie,
    },
    payload: {
      operationId: randomUUID(),
      expectedVersion: action.version,
      attempt: 'tried',
      helpfulness: 'unhelpful',
      reason: '虚构反馈保密标记',
    },
  });
  assert.equal(feedback.statusCode, 200, feedback.body);

  const snapshot = async () =>
    (
      await f.pool.query(
        `select
         (select jsonb_agg(to_jsonb(a) order by a.id) from actions a where a.owner_id=$1) as cards,
         (select jsonb_agg(to_jsonb(o) order by o.operation_id) from action_operations o where o.owner_id=$1) as writes,
         (select to_jsonb(c) from conversations c where c.id=$2) as conversation,
         (select to_jsonb(r) from runs r where r.id=$3) as run,
         (select count(*)::int from data_deletion_operations) as receipts`,
        [owner.id, conversation, source],
      )
    ).rows[0];

  const before = await snapshot();
  const counts = { ...f.counts };
  const target = { targetType: 'action', targetId: action.id };
  const { result, input } = await previewAction(f, owner, action.id);
  assert.equal(result.targetType, 'action');
  assert.equal(result.targetId, action.id);
  assert.equal(result.action.title, '虚构行动');
  assert.equal(result.action.sourceState, 'available');
  assert.equal(result.keepsChatHistory, true);
  assert.equal(result.resetsChatContext, false);
  assert.ok(!('memoryText' in result));
  assert.ok(!JSON.stringify(result).includes('虚构反馈保密标记'));
  assert.deepEqual(result.affected, {
    actions: 1,
    feedbacks: 1,
    attachments: 0,
    conversations: 0,
    activeRuns: 0,
    summaries: 0,
  });
  assert.equal(
    (await f.call(owner, 'GET', `/api/actions/${independent.id}`)).statusCode,
    200,
  );
  for (const [actor, payload, code] of [
    [other, target, 404],
    [owner, { ...target, targetId: randomUUID() }, 404],
    [owner, { ...target, targetType: 'memory' }, 404],
    [owner, { ...target, targetType: 'conversation' }, 404],
    [owner, { ...target, targetId: 'invalid' }, 400],
  ] as const) {
    assert.equal(
      (await f.call(actor, 'POST', previewUrl, payload)).statusCode,
      code,
    );
  }
  for (const [headers, code] of [
    [{ origin: 'http://127.0.0.1:5173', 'x-csrf-protection': '1' }, 401],
    [
      {
        origin: 'https://other.example',
        'x-csrf-protection': '1',
        cookie: owner.cookie,
      },
      403,
    ],
    [{ origin: 'http://127.0.0.1:5173', cookie: owner.cookie }, 403],
  ] as const) {
    const response = await f.app.inject({
      method: 'POST',
      url: previewUrl,
      headers,
      payload: target,
    });
    assert.equal(response.statusCode, code);
  }
  assert.equal(
    (await f.call(owner, 'GET', actionReceiptUrl(action.id))).statusCode,
    404,
  );
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(f.counts, counts);

  await f.pool.query(
    'update runs set superseded_at=clock_timestamp() where id=$1',
    [source],
  );
  const redacted = await previewAction(f, owner, action.id);
  assert.equal(redacted.result.action.sourceState, 'needs_review');
  assert.equal(redacted.result.action.title, '待复核的历史行动');
  assert.ok(!JSON.stringify(redacted.result).includes('虚构行动'));
  const confirmation = await f.call(owner, 'POST', confirmUrl, redacted.input);
  assert.equal(confirmation.statusCode, 200, confirmation.body);
  assert.deepEqual(confirmation.json().affected, redacted.result.affected);
  assert.equal(
    (await f.call(owner, 'GET', `/api/actions/${action.id}`)).statusCode,
    404,
  );
  assert.equal(
    (await f.call(owner, 'GET', `/api/actions/${independent.id}`)).statusCode,
    200,
  );
  const after = await snapshot();
  assert.deepEqual(after.conversation, before.conversation);
  assert.equal(after.run.superseded_at !== null, true);
  assert.equal(after.receipts, 1);
  assert.deepEqual(f.counts, counts);
});

test('T15 行动删除预览：追溯派生链、活动运行、摘要与过期范围', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const child = await createChild(f, owner);
  const chat = await childChat(f, owner, child);
  await f.seed(owner, chat);
  const source = (await f.run(owner, chat)).events[0]!.runId;
  const root = await saveAction(f, owner, source);
  const unused = await previewAction(f, owner, root.id);

  const inputFor = (action: typeof root) => ({
    ...f.payload('根据选中的行动继续讨论'),
    actionContext: {
      actionId: action.id,
      expectedVersion: action.version,
      excerpt: action.steps,
      feedbackFields: [],
    },
  });

  const first = (await f.run(owner, chat, inputFor(root))).events[0]!.runId;
  const derived = await saveAction(f, owner, first);
  const second = (await f.run(owner, chat, inputFor(derived))).events[0]!.runId;
  await saveAction(f, owner, second);

  const stale = await f.call(owner, 'POST', confirmUrl, unused.input);
  assert.equal(stale.statusCode, 409);
  assert.match(stale.json().message, /删除预览已失效/);
  const graph = await previewAction(f, owner, root.id);
  assert.equal(graph.result.resetsChatContext, true);
  assert.deepEqual(graph.result.affected, {
    conversations: 1,
    activeRuns: 0,
    summaries: 1,
    actions: 3,
    attachments: 2,
    feedbacks: 0,
  });

  const entered = f.hold('answer');
  const pending = f.run(owner, chat, inputFor(root));
  await Promise.race([
    entered,
    pending.then(() => assert.fail('预期有等待中的运行')),
  ]);
  let during: Awaited<ReturnType<typeof previewAction>>;
  try {
    const counts = { ...f.counts };
    during = await previewAction(f, owner, root.id);
    assert.equal(during.result.affected.activeRuns, 1);
    assert.equal(during.result.affected.attachments, 3);
    assert.deepEqual(f.counts, counts);
    const previous = await f.call(owner, 'POST', confirmUrl, graph.input);
    assert.equal(previous.statusCode, 409);
    assert.match(previous.json().message, /删除预览已失效/);
  } finally {
    f.behavior('normal');
    f.release();
    await pending;
  }
  const changedRun = await f.call(owner, 'POST', confirmUrl, during.input);
  assert.equal(changedRun.statusCode, 409);
  assert.match(changedRun.json().message, /删除预览已失效/);

  const current = await previewAction(f, owner, root.id);
  const past = Date.now() - 660_000;
  const clock = t.mock.method(Date, 'now', () => past);
  const expired = deletionPreviewTokens(
    'synthetic-context-secret-at-least-32-characters',
  ).issue(
    owner.id,
    current.input,
    current.input.previewToken.split('.')[1]!,
  ).previewToken;
  clock.mock.restore();
  const overdue = await f.call(owner, 'POST', confirmUrl, {
    ...current.input,
    previewToken: expired,
  });
  assert.equal(overdue.statusCode, 409);
  assert.match(overdue.json().message, /删除预览已失效/);

  const feedback = await f.app.inject({
    method: 'PUT',
    url: `/api/actions/${derived.id}/feedback`,
    headers: {
      origin: 'http://127.0.0.1:5173',
      'x-csrf-protection': '1',
      cookie: owner.cookie,
    },
    payload: {
      operationId: randomUUID(),
      expectedVersion: derived.version,
      attempt: 'tried',
      helpfulness: null,
      reason: '',
    },
  });
  assert.equal(feedback.statusCode, 200, feedback.body);
  const changedFeedback = await f.call(
    owner,
    'POST',
    confirmUrl,
    current.input,
  );
  assert.equal(changedFeedback.statusCode, 409);
  assert.match(changedFeedback.json().message, /删除预览已失效/);

  // 前一版本的附件仍计入清理数量，已经隔离的历史无需再次推进会话起点。
  await f.pool.query('update conversations set version=version+1 where id=$1', [
    chat,
  ]);
  const old = await previewAction(f, owner, root.id);
  assert.equal(old.result.resetsChatContext, false);
  assert.deepEqual(old.result.affected, {
    conversations: 0,
    activeRuns: 0,
    summaries: 0,
    actions: 3,
    attachments: 3,
    feedbacks: 1,
  });
  assert.equal(
    (
      await f.pool.query(
        'select count(*)::int as total from data_deletion_operations',
      )
    ).rows[0].total,
    0,
  );
  const receipt = await f.call(owner, 'POST', confirmUrl, old.input);
  assert.equal(receipt.statusCode, 200, receipt.body);
  assert.deepEqual(receipt.json().affected, old.result.affected);
  const conversation = (
    await f.call(owner, 'GET', `/api/conversations/${chat}`)
  ).json();
  assert.equal(conversation.version, 2);
  assert.equal(
    (await f.call(owner, 'GET', `/api/actions/${derived.id}`)).statusCode,
    404,
  );
});

function attachedAction(action: {
  id: string;
  version: number;
  steps: string;
}) {
  return {
    actionId: action.id,
    expectedVersion: action.version,
    excerpt: action.steps,
    feedbackFields: [],
  };
}

test('T15 清理和回执同事务：失败回滚、跨标签页重放、确认在途与旧请求竞争', async (t) => {
  const f = await createContextApp(t);
  const { owner, memory } = await basicTarget(f);
  const memoryPlan = await preview(f, owner, memory.id);
  const memoryResponse = await f.call(
    owner,
    'POST',
    confirmUrl,
    memoryPlan.input,
  );
  assert.equal(memoryResponse.statusCode, 200, memoryResponse.body);
  const other = await f.actor();
  const chat = await f.conversation(owner);
  const unaffectedChat = await f.conversation(owner);
  const source = (await f.run(owner, chat)).events[0]!.runId;
  const action = await saveAction(f, owner, source, '待删除行动附件标记');
  const independent = await saveAction(f, owner, source);
  const context = attachedAction(action);
  const linked = (
    await f.run(owner, chat, {
      ...f.payload('曾使用行动的问题'),
      actionContext: context,
    })
  ).events[0]!.runId;
  const derived = await saveAction(f, owner, linked);
  const receiptUrl = actionReceiptUrl(action.id);
  const plan = await previewAction(f, owner, action.id);
  assert.deepEqual(plan.result.affected, {
    actions: 2,
    attachments: 1,
    feedbacks: 0,
    conversations: 1,
    summaries: 0,
    activeRuns: 0,
  });

  const sourceRow = async () =>
    (
      await f.pool.query('select to_jsonb(r) as row from runs r where id=$1', [
        source,
      ])
    ).rows[0];

  const before = {
    unaffected: (
      await f.call(owner, 'GET', `/api/conversations/${unaffectedChat}`)
    ).body,
    source: await sourceRow(),
  };

  await f.pool
    .query(`create function test_action_receipt() returns trigger language plpgsql as $$
    begin raise exception 'injected action deletion failure'; end $$;
    create trigger test_action_receipt before insert on data_deletion_operations
      for each row execute function test_action_receipt()`);
  const failed = await f.call(owner, 'POST', confirmUrl, plan.input);
  assert.equal(failed.statusCode, 500);
  assert.doesNotMatch(failed.body, /injected action deletion/);
  assert.equal((await f.call(owner, 'GET', receiptUrl)).statusCode, 404);
  const afterFailure = await previewAction(f, owner, action.id);
  assert.equal(
    afterFailure.input.previewToken.split('.')[1],
    plan.input.previewToken.split('.')[1],
  );
  const linkedBefore = (
    await f.pool.query(
      'select action_context, action_payload from runs where id=$1',
      [linked],
    )
  ).rows[0];
  assert.equal(linkedBefore.action_context.actionId, action.id);
  assert.match(linkedBefore.action_payload, /待删除行动附件标记/);

  const gate = 916202604;
  await f.pool
    .query(`create or replace function test_action_receipt() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(${gate}); return new; end $$`);
  const gateClient = await f.pool.connect();
  await gateClient.query('select pg_advisory_lock($1)', [gate]);
  const pending = f.call(owner, 'POST', confirmUrl, plan.input);
  let duplicate: typeof pending | undefined;
  let competing: typeof pending | undefined;
  let stale: typeof pending | undefined;
  f.bodies.length = 0;
  try {
    const signal = AbortSignal.timeout(5000);
    while (
      !(
        await f.pool.query(
          'select 1 from pg_locks where locktype=$1 and objid=$2::oid and not granted',
          ['advisory', gate],
        )
      ).rowCount
    )
      await delay(25, undefined, { signal });
    assert.equal((await f.call(owner, 'GET', receiptUrl)).statusCode, 404);
    duplicate = f.call(owner, 'POST', confirmUrl, plan.input);
    competing = f.call(owner, 'POST', confirmUrl, {
      ...plan.input,
      operationId: randomUUID(),
    });
    stale = f.call(owner, 'POST', `/api/conversations/${chat}/runs`, {
      ...f.payload('不能用旧版本发送'),
      actionContext: context,
    });
    assert.equal(
      await Promise.race([stale.then(() => true), delay(50, false)]),
      false,
    );
  } finally {
    await gateClient.query('select pg_advisory_unlock($1)', [gate]);
    gateClient.release();
  }
  assert.equal((await pending).statusCode, 200);
  assert.equal((await competing)?.statusCode, 409);
  assert.equal((await stale)?.statusCode, 409);
  assert.equal(f.bodies.length, 0);
  const recovered = await f.call(owner, 'GET', receiptUrl);
  assert.equal(recovered.statusCode, 200, recovered.body);
  assert.equal(recovered.headers['cache-control'], 'no-store');
  const receipt = recovered.json<DataDeletionReceipt>();
  assert.equal(receipt.targetType, 'action');
  assert.equal(receipt.targetId, action.id);
  assert.equal(receipt.operationId, plan.input.operationId);
  assert.deepEqual(receipt.affected, plan.result.affected);
  assert.deepEqual((await duplicate)?.json(), receipt);
  assert.ok(!('action' in receipt));
  assert.equal((await f.call(other, 'GET', receiptUrl)).statusCode, 404);
  assert.equal(
    (await f.call(owner, 'GET', actionReceiptUrl(memory.id))).statusCode,
    404,
  );
  assert.deepEqual(
    (await f.call(owner, 'POST', confirmUrl, memoryPlan.input)).json(),
    memoryResponse.json(),
  );
  assert.equal(
    (
      await f.call(owner, 'POST', confirmUrl, {
        ...plan.input,
        targetType: 'memory',
      })
    ).statusCode,
    409,
  );
  assert.equal(
    (await f.call(owner, 'GET', actionReceiptUrl(derived.id))).statusCode,
    404,
  );
  for (const { id } of [action, derived]) {
    assert.equal(
      (await f.call(owner, 'GET', `/api/actions/${id}`)).statusCode,
      404,
    );
  }
  assert.equal(
    (await f.call(owner, 'GET', `/api/actions/${independent.id}`)).statusCode,
    200,
  );
  assert.deepEqual(
    (
      await f.pool.query(
        'select target_id from action_operations where target_id=any($1::text[])',
        [[action.id, derived.id]],
      )
    ).rows,
    [],
  );
  assert.deepEqual(
    (
      await f.pool.query(
        'select action_context, action_payload from runs where id=$1',
        [linked],
      )
    ).rows,
    [{ action_context: null, action_payload: null }],
  );
  assert.equal(
    (await f.call(owner, 'GET', `/api/conversations/${unaffectedChat}`)).body,
    before.unaffected,
  );
  assert.deepEqual(await sourceRow(), before.source);
  assert.equal(
    (
      await f.call(owner, 'POST', `/api/conversations/${chat}/runs`, {
        ...f.payload(),
        expectedVersion: 2,
        actionContext: context,
      })
    ).statusCode,
    404,
  );
  assert.equal(f.bodies.length, 0);
  const next = await f.run(owner, chat, {
    ...f.payload('删除后独立的新问题'),
    expectedVersion: 2,
  });
  assert.ok(next.events.some((event) => event.type === 'answer.final'));
  assert.doesNotMatch(
    JSON.stringify(f.bodies),
    /待删除行动附件标记|曾使用行动的问题/,
  );
  assert.equal(
    (await f.call(owner, 'POST', '/api/auth/sign-out', {})).statusCode,
    200,
  );
  assert.equal((await f.call(owner, 'GET', receiptUrl)).statusCode, 401);
});

for (const stage of ['answer', 'summary'] as const) {
  test(`T15 删除结束等待中的 ${stage}，迟到结果与摘要不落库`, async (t) => {
    const f = await createContextApp(t);
    const owner = await f.actor();
    const chat = await f.conversation(owner);
    const source = (await f.run(owner, chat)).events[0]!.runId;
    const action = await saveAction(f, owner, source, '虚构旧行动不可回流');
    const context = attachedAction(action);
    const copied = (
      await f.run(owner, chat, {
        ...f.payload('已经使用待删行动'),
        actionContext: context,
      })
    ).events[0]!.runId;
    if (stage === 'summary') await f.seed(owner, chat);

    const entered = f.hold(stage);
    const pending = f.run(owner, chat, f.payload('未选用附件的在途追问'));
    await Promise.race([
      entered,
      pending.then(() => assert.fail('预期已进入上游等待')),
    ]);
    try {
      const plan = await previewAction(f, owner, action.id);
      assert.equal(plan.result.affected.activeRuns, 1);
      const counts = { ...f.counts };
      const confirmation = await f.call(owner, 'POST', confirmUrl, plan.input);
      assert.equal(confirmation.statusCode, 200, confirmation.body);
      assert.deepEqual(f.counts, counts);
    } finally {
      f.behavior('normal');
      f.release();
    }
    const { events } = await pending;
    assert.ok(
      events.some(
        (event) =>
          event.type === 'run.ended' && event.reason === 'CONTEXT_CHANGED',
      ),
    );
    assert.ok(!events.some((event) => event.type === 'answer.final'));
    assert.equal(
      (
        await f.pool.query(
          'select 1 from conversation_summaries where conversation_id=$1',
          [chat],
        )
      ).rowCount,
      0,
    );
    const older = await f.call(owner, 'GET', `/api/runs/${copied}`);
    assert.equal(older.json().status, 'completed');
    assert.ok(older.json().result);
    assert.equal(
      (await f.call(owner, 'GET', `/api/runs/${copied}/action-draft`))
        .statusCode,
      409,
    );

    f.bodies.length = 0;
    const next = await f.run(owner, chat, {
      ...f.payload('新背景的问题'),
      expectedVersion: 2,
    });
    assert.ok(next.events.some((event) => event.type === 'answer.final'));
    assert.doesNotMatch(
      JSON.stringify(f.bodies),
      /旧行动不可回流|已经使用待删行动|未选用附件的在途追问/,
    );
  });
}

test('T15 知识短追问不恢复旧行动，受影响历史的有效公开引用仍可回看', async (t) => {
  const queries: string[] = [];
  const card = approvedKnowledge(
    'ACTION-DELETION-READING',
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
    transport: async () => googleTextResponse(`${card.originalText}[cite:K1]`),
  });
  await createKnowledgeRepository(f.db).import(card, 0);
  await createVectorRepository(f.db).index(
    card.sourceId,
    manifestHash(card),
    knowledgeEmbeddingProfile,
    [testVector()],
  );
  const owner = await f.actor();
  const chat = await f.conversation(owner);
  const source = (await f.run(owner, chat, f.payload('怎样和孩子共读？')))
    .events[0]!.runId;
  const action = await saveAction(f, owner, source, '已删除行动的独有标记');
  const linked = (
    await f.run(owner, chat, {
      ...f.payload('怎样按这个行动共读？'),
      actionContext: attachedAction(action),
    })
  ).events[0]!.runId;
  const before = (await f.call(owner, 'GET', `/api/runs/${linked}`)).json();
  assert.equal(before.result.answerType, 'knowledge-chat');
  assert.equal(before.references.length, 1);
  const plan = await previewAction(f, owner, action.id);
  assert.equal(
    (await f.call(owner, 'POST', confirmUrl, plan.input)).statusCode,
    200,
  );
  queries.length = 0;
  const follow = await f.run(owner, chat, {
    ...f.payload('那怎么办？'),
    expectedVersion: 2,
  });
  assert.ok(
    follow.events.some(
      (event) =>
        event.type === 'run.ended' &&
        event.reason === 'KNOWLEDGE_NEEDS_CONTEXT',
    ),
  );
  assert.deepEqual(queries, []);
  const after = (await f.call(owner, 'GET', `/api/runs/${linked}`)).json();
  assert.equal(after.status, 'completed');
  assert.deepEqual(after.result, before.result);
  assert.deepEqual(after.references, before.references);
  const next = await f.run(owner, chat, {
    ...f.payload('今天怎样一起看图画？'),
    expectedVersion: 2,
  });
  assert.ok(next.events.some((event) => event.type === 'answer.final'));
  assert.deepEqual(queries, ['今天怎样一起看图画?']);
});

for (const archived of [false, true]) {
  test(`T15 阻止缓冲的成功终态（${archived ? '已隔离历史' : '当前会话'}）`, async (t) => {
    const f = await createContextApp(t);
    const owner = await f.actor();
    const chat = await f.conversation(owner);
    const source = (await f.run(owner, chat)).events[0]!.runId;
    const action = await saveAction(f, owner, source);
    const repository = runRepository(f.db, f.config);
    const runner = createRunner(repository, {
      async *generate() {
        yield { delta: '缓冲中的虚构正文。' };
      },
    });
    t.after(() => runner.close());
    const [session] = (
      await f.pool.query('select id from session where user_id=$1', [owner.id])
    ).rows;
    const { row } = await repository.create(owner.id, session.id, chat, {
      ...f.payload(),
      actionContext: attachedAction(action),
    });
    const stream = runner.stream(row);
    try {
      let event = await stream.next();
      while (
        !event.done &&
        !readFrames(event.value).some((frame) =>
          archived
            ? frame.type === 'answer.final'
            : frame.type === 'run.activity' &&
              frame.activity.kind === 'generating' &&
              frame.activity.status === 'succeeded',
        )
      )
        event = await stream.next();
      assert.equal(event.done, false);
      assert.equal(
        (await repository.get(owner.id, row.id)).status,
        'completed',
      );
      if (archived)
        await f.pool.query(
          'update conversations set version=version+1 where id=$1',
          [chat],
        );
      const plan = await previewAction(f, owner, action.id);
      assert.equal(plan.result.resetsChatContext, !archived);
      assert.equal(
        (await f.call(owner, 'POST', confirmUrl, plan.input)).statusCode,
        200,
      );
      const late = [];
      for await (const part of stream) late.push(...readFrames(part));
      assert.ok(!late.some((frame) => frame.type === 'answer.final'));
      assert.ok(
        late.some(
          (frame) =>
            frame.type === 'answer.retract' &&
            frame.reason === 'CONTEXT_CHANGED',
        ),
      );
      assert.ok(
        late.some(
          (frame) => frame.type === 'run.ended' && frame.status === 'rejected',
        ),
      );
      const historical = await repository.get(owner.id, row.id);
      assert.equal(historical.status, 'completed');
      assert.ok(historical.result);
    } finally {
      await stream.return(undefined);
    }
  });
}

async function basicTarget(f: Fixture) {
  const owner = await f.actor();
  const child = await createChild(f, owner);
  const conversation = await childChat(f, owner, child);
  const [source] = await f.seed(owner, conversation, ['虚构记忆来源']);
  const memory = await saveMemory(f, owner, conversation, source!.id);
  return { owner, child, conversation, memory };
}

test('T13 删除预览：账号隔离、变化与到期、确认重放和取消零写入', async (t) => {
  const f = await createContextApp(t);
  const { owner, child, conversation, memory } = await basicTarget(f);
  const other = await f.actor();
  const target = { targetType: 'memory' as const, targetId: memory.id };
  assert.equal(
    (await f.call(other, 'POST', previewUrl, target)).statusCode,
    404,
  );
  assert.equal(
    (
      await f.call(owner, 'POST', previewUrl, {
        ...target,
        targetType: 'account',
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await f.app.inject({
        method: 'POST',
        url: previewUrl,
        payload: target,
        headers: { origin: 'http://127.0.0.1:5173', 'x-csrf-protection': '1' },
      })
    ).statusCode,
    401,
  );
  assert.equal(
    (
      await f.app.inject({
        method: 'POST',
        url: previewUrl,
        payload: target,
        headers: {
          origin: 'https://other.example',
          'x-csrf-protection': '1',
          cookie: owner.cookie,
        },
      })
    ).statusCode,
    403,
  );

  const before = async () =>
    (
      await f.pool.query(
        `select
    (select to_jsonb(m) from memories m where id=$1) as memory,
    (select to_jsonb(c) from conversations c where id=$2) as conversation,
    (select count(*)::int from data_deletion_operations) as receipts`,
        [memory.id, conversation],
      )
    ).rows[0];

  const initial = await before();
  const first = await preview(f, owner, memory.id);
  assert.equal(first.result.child.id, child.id);
  assert.equal(first.result.memoryText, memory.text);
  assert.equal(first.result.keepsChatHistory, true);
  assert.equal(first.result.resetsChatContext, true);
  assert.deepEqual(first.result.affected, {
    conversations: 1,
    activeRuns: 0,
    summaries: 0,
    actions: 0,
    attachments: 0,
  });
  assert.equal(
    (await f.call(other, 'POST', confirmUrl, first.input)).statusCode,
    409,
  );
  assert.equal(
    (
      await f.app.inject({
        method: 'POST',
        url: confirmUrl,
        payload: first.input,
        headers: { origin: 'http://127.0.0.1:5173', cookie: owner.cookie },
      })
    ).statusCode,
    403,
  );
  const changedMac = first.input.previewToken.replace(/.$/, (last) =>
    last === '0' ? '1' : '0',
  );
  assert.equal(
    (
      await f.call(owner, 'POST', confirmUrl, {
        ...first.input,
        previewToken: changedMac,
      })
    ).statusCode,
    409,
  );
  const past = Date.now() - 660_000;
  const clock = t.mock.method(Date, 'now', () => past);
  const expired = deletionPreviewTokens(
    'synthetic-context-secret-at-least-32-characters',
  ).issue(
    owner.id,
    target,
    first.input.previewToken.split('.')[1]!,
  ).previewToken;
  clock.mock.restore();
  assert.equal(
    (
      await f.call(owner, 'POST', confirmUrl, {
        ...first.input,
        previewToken: expired,
      })
    ).statusCode,
    409,
  );
  assert.deepEqual(await before(), initial);

  const nested = await childChat(f, owner, child);
  assert.equal(
    (await f.call(owner, 'POST', confirmUrl, first.input)).statusCode,
    409,
  );
  const afterChild = await preview(f, owner, memory.id);
  const correction = await f.app.inject({
    method: 'PATCH',
    url: `/api/memories/${memory.id}`,
    headers: {
      origin: 'http://127.0.0.1:5173',
      'x-csrf-protection': '1',
      cookie: owner.cookie,
    },
    payload: {
      operationId: randomUUID(),
      expectedVersion: memory.version,
      text: '虚构已纠正记忆',
    },
  });
  assert.equal(correction.statusCode, 200, correction.body);
  assert.equal(
    (await f.call(owner, 'POST', confirmUrl, afterChild.input)).statusCode,
    409,
  );
  const current = await preview(f, owner, memory.id);
  assert.equal(current.result.affected.conversations, 2);
  const [result, retry] = await Promise.all([
    f.call(owner, 'POST', confirmUrl, current.input),
    f.call(owner, 'POST', confirmUrl, current.input),
  ]);
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(retry.statusCode, 200, retry.body);
  const receipt = result.json<DataDeletionReceipt>();
  assert.deepEqual(retry.json(), receipt);
  assert.equal(receipt.status, 'completed');
  assert.doesNotMatch(result.body, /虚构已纠正记忆|previewToken/);
  assert.equal((await before()).receipts, 1);
  assert.equal(
    (await f.call(owner, 'GET', `/api/memories/${memory.id}`)).statusCode,
    404,
  );
  assert.equal(
    (
      await f.call(owner, 'POST', confirmUrl, {
        ...current.input,
        targetId: randomUUID(),
      })
    ).statusCode,
    409,
  );
  assert.equal(
    (
      await f.call(owner, 'POST', confirmUrl, {
        ...current.input,
        operationId: randomUUID(),
      })
    ).statusCode,
    409,
  );
  const after = await f.pool.query(
    'select version, deletion_reset_version from conversations where id = any($1::text[])',
    [[conversation, nested]],
  );
  assert.deepEqual(after.rows, [
    { version: 2, deletion_reset_version: 2 },
    { version: 2, deletion_reset_version: 2 },
  ]);
  assert.deepEqual(f.counts, { summaries: 0, answers: 0 });
});

test('T13 删除事务：物理清理关联副本、保留回看、停止旧流且只影响目标孩子', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const another = await f.actor();
  const child = await createChild(f, owner);
  const origin = await childChat(f, owner, child);
  const target = await childChat(f, owner, child);
  const sibling = await childChat(f, owner, await createChild(f, owner));
  const temporary = await f.conversation(owner);
  const foreign = await childChat(f, another, await createChild(f, another));
  await f.seed(owner, origin);
  const source = (await f.run(owner, origin, f.payload(marker))).events[0]!
    .runId;
  const sourceAction = await saveAction(f, owner, source);
  const carried = await f.run(owner, origin, {
    ...f.payload('原来的行动怎么调整？'),
    actionContext: {
      actionId: sourceAction.id,
      expectedVersion: sourceAction.version,
      excerpt: sourceAction.steps,
      feedbackFields: [],
    },
  });
  const derived = await saveAction(f, owner, carried.events[0]!.runId);
  const memory = await saveMemory(f, owner, origin, source);
  const selected = { memoryId: memory.id, expectedVersion: memory.version };
  const attached = await f.run(owner, target, {
    ...f.payload('用选择的背景回答'),
    memoryContext: selected,
  });
  const attachedId = attached.events[0]!.runId;
  const attachedAction = await saveAction(f, owner, attachedId);
  const independent = (await f.run(owner, target, f.payload('独立的共读问题')))
    .events[0]!.runId;
  const independentAction = await saveAction(f, owner, independent);
  const otherMemory = await saveMemory(
    f,
    owner,
    target,
    independent,
    '虚构独立偏好',
  );
  await f.seed(owner, sibling);
  await f.run(owner, sibling);

  const summaryIds = async () =>
    (
      await f.pool.query(
        'select conversation_id from conversation_summaries where owner_id=$1 order by conversation_id',
        [owner.id],
      )
    ).rows.map((row) => row.conversation_id);

  assert.ok((await summaryIds()).includes(origin));
  assert.ok((await summaryIds()).includes(sibling));

  const siblings = async () =>
    (
      await f.pool.query(
        'select to_jsonb(c) as value from conversations c where id = any($1::text[]) order by id',
        [[sibling, temporary, foreign]],
      )
    ).rows;

  const unchanged = await siblings();
  const oldAge = (
    await f.call(owner, 'GET', `/api/conversations/${target}`)
  ).json();

  const entered = f.hold('answer');
  const pending = f.run(owner, target, {
    ...f.payload('仍在等待的回答'),
    memoryContext: selected,
  });
  await Promise.race([
    entered,
    pending.then(() => {
      throw new Error('测试轮次未进入上游等待');
    }),
  ]);
  try {
    const plan = await preview(f, owner, memory.id);
    assert.equal(plan.result.affected.conversations, 2);
    assert.equal(plan.result.affected.actions, 3);
    assert.equal(plan.result.affected.activeRuns, 1);
    assert.equal(plan.result.affected.attachments, 3);
    const response = await f.call(owner, 'POST', confirmUrl, plan.input);
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(
      response.json<DataDeletionReceipt>().affected,
      plan.result.affected,
    );
  } finally {
    f.release();
  }
  const stopped = await pending;
  assert.ok(
    stopped.events.some(
      (event) =>
        event.type === 'run.ended' && event.reason === 'CONTEXT_CHANGED',
    ),
  );
  assert.ok(!stopped.events.some((event) => event.type === 'answer.final'));
  f.behavior('normal');
  assert.deepEqual(await siblings(), unchanged);
  assert.deepEqual(await summaryIds(), [sibling]);
  assert.equal(
    (await f.call(owner, 'GET', `/api/memories/${otherMemory.id}`)).statusCode,
    200,
  );
  for (const { id } of [sourceAction, derived, attachedAction]) {
    assert.equal(
      (await f.call(owner, 'GET', `/api/actions/${id}`)).statusCode,
      404,
    );
  }
  const copied = await f.pool.query(
    'select count(*)::int AS n from action_operations where target_id = any($1::text[])',
    [[sourceAction.id, derived.id, attachedAction.id]],
  );
  assert.equal(copied.rows[0].n, 0);
  const snapshot = await f.pool.query(
    'select memory_context, memory_history_excluded, action_payload, result from runs where id=$1',
    [attachedId],
  );
  assert.deepEqual(snapshot.rows[0].memory_context, null);
  assert.equal(snapshot.rows[0].memory_history_excluded, true);
  assert.ok(snapshot.rows[0].result);
  const cleared = await f.pool.query(
    'select action_context, action_payload from runs where id=$1',
    [carried.events[0]!.runId],
  );
  assert.deepEqual(cleared.rows[0], {
    action_context: null,
    action_payload: null,
  });

  const after = (
    await f.call(owner, 'GET', `/api/conversations/${target}`)
  ).json();
  assert.deepEqual(after.age, oldAge.age);
  assert.equal(after.backgroundStartedAt, oldAge.backgroundStartedAt);
  const local = (
    await f.call(owner, 'GET', `/api/conversations/${target}/messages`)
  ).json();
  assert.ok(
    local.items.some(
      (item: {
        id: string;
        result: unknown;
        background: { readOnly: boolean };
      }) => item.id === attachedId && item.result && item.background.readOnly,
    ),
  );
  const keep = await f.call(
    owner,
    'GET',
    `/api/actions/${independentAction.id}`,
  );
  assert.equal(keep.statusCode, 200, keep.body);
  assert.equal(keep.json().steps, independentAction.steps);
  const copiedAction = await f.call(
    owner,
    'POST',
    `/api/actions/${independentAction.id}/continue`,
    {
      expectedVersion: independentAction.version,
      expectedConversationVersion: 2,
      excerpt: independentAction.steps,
      feedbackFields: [],
    },
  );
  assert.equal(copiedAction.statusCode, 409);

  f.bodies.length = 0;
  const stale = await f.call(
    owner,
    'POST',
    `/api/conversations/${target}/runs`,
    { ...f.payload(), memoryContext: selected, expectedVersion: 2 },
  );
  assert.equal(stale.statusCode, 404, stale.body);
  assert.equal(f.bodies.length, 0);
  const newRound = await f.run(owner, target, {
    ...f.payload('全新的问题。'),
    expectedVersion: 2,
  });
  assert.ok(newRound.events.some((event) => event.type === 'answer.final'));
  const sent = JSON.stringify(f.bodies);
  assert.doesNotMatch(sent, /待删除记忆|用选择的背景回答|独立的共读问题/);
});

test('T13 确认失败整体回滚，重试与建会话、发送并发时按重置边界提交', async (t) => {
  const f = await createContextApp(t);
  const { owner, child, conversation, memory } = await basicTarget(f);
  const plan = await preview(f, owner, memory.id);
  await f.pool
    .query(`create function test_deletion_receipt() returns trigger language plpgsql as $$
    begin raise exception 'injected deletion failure'; end $$;
    create trigger test_deletion_receipt before insert on data_deletion_operations for each row execute function test_deletion_receipt()`);
  const failed = await f.call(owner, 'POST', confirmUrl, plan.input);
  assert.equal(failed.statusCode, 500, failed.body);
  assert.doesNotMatch(failed.body, /injected/);
  const preserved = await preview(f, owner, memory.id);
  assert.deepEqual(preserved.result.affected, plan.result.affected);
  assert.equal(
    preserved.result.previewToken.split('.')[1],
    plan.result.previewToken.split('.')[1],
  );
  assert.equal(
    (
      await f.pool.query(
        'select count(*)::int AS n from data_deletion_operations',
      )
    ).rows[0].n,
    0,
  );

  const gate = 916202603;
  await f.pool
    .query(`create or replace function test_deletion_receipt() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(${gate}); return new; end $$`);
  const gateClient = await f.pool.connect();
  await gateClient.query('select pg_advisory_lock($1)', [gate]);
  const pending = f.call(owner, 'POST', confirmUrl, plan.input);
  let created: Promise<string> | undefined;
  let send: ReturnType<Fixture['call']> | undefined;
  try {
    const signal = AbortSignal.timeout(5000);
    while (
      !(
        await f.pool.query(
          'select 1 from pg_locks where locktype=$1 and objid=$2::oid and not granted',
          ['advisory', gate],
        )
      ).rowCount
    )
      await delay(25, undefined, { signal });
    created = childChat(f, owner, child);
    send = f.call(
      owner,
      'POST',
      `/api/conversations/${conversation}/runs`,
      f.payload('旧页面发送'),
    );
    const early = await Promise.race([
      created.then(() => true),
      send.then(() => true),
      delay(70, false),
    ]);
    assert.equal(early, false);
  } finally {
    await gateClient.query('select pg_advisory_unlock($1)', [gate]);
    gateClient.release();
  }
  assert.equal((await pending).statusCode, 200);
  const chat = await created;
  assert.ok(chat);
  assert.equal((await send)?.statusCode, 409);
  const result = await f.run(owner, chat);
  assert.ok(result.events.some((event) => event.type === 'answer.final'));
  const versions = (
    await f.pool.query(
      'select id, version from conversations where id = any($1::text[])',
      [[conversation, chat]],
    )
  ).rows;
  assert.equal(versions.find(({ id }) => id === conversation)?.version, 2);
  assert.equal(versions.find(({ id }) => id === chat)?.version, 1);
});

test('T13 删除与最终提交竞争：已落库历史保留，缓冲中的旧 final 和成功终态撤回', async (t) => {
  const f = await createContextApp(t);
  const { owner, conversation, memory } = await basicTarget(f);
  const repository = runRepository(f.db, f.config);
  const runner = createRunner(repository, {
    async *generate() {
      yield { delta: '缓冲中的虚构正文。' };
    },
  });
  t.after(() => runner.close());
  const [session] = (
    await f.pool.query('select id from session where user_id=$1', [owner.id])
  ).rows;
  const { row } = await repository.create(owner.id, session.id, conversation, {
    ...f.payload(),
    memoryContext: { memoryId: memory.id, expectedVersion: memory.version },
  });
  const stream = runner.stream(row);
  try {
    let event = await stream.next();
    while (
      !event.done &&
      !readFrames(event.value).some(
        (frame) =>
          frame.type === 'run.activity' &&
          frame.activity.kind === 'generating' &&
          frame.activity.status === 'succeeded',
      )
    )
      event = await stream.next();
    assert.equal(event.done, false);
    assert.equal((await repository.get(owner.id, row.id)).status, 'completed');
    const plan = await preview(f, owner, memory.id);
    assert.equal(
      (await f.call(owner, 'POST', confirmUrl, plan.input)).statusCode,
      200,
    );

    const late = [];
    for await (const part of stream) late.push(...readFrames(part));
    assert.ok(
      late.some(
        (frame) =>
          frame.type === 'answer.retract' && frame.reason === 'CONTEXT_CHANGED',
      ),
    );
    assert.ok(
      late.some(
        (frame) => frame.type === 'run.ended' && frame.status === 'rejected',
      ),
    );
    assert.ok(!late.some((frame) => frame.type === 'answer.final'));
    const historical = await repository.get(owner.id, row.id);
    assert.equal(historical.status, 'completed');
    assert.ok(historical.result);
  } finally {
    await stream.return(undefined);
  }
});
