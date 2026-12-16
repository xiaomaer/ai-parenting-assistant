import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  todayInShanghai,
  type AccountDeletionPreview,
} from '@parenting/contracts';
import { runRepository } from '../src/runs/repository.js';
import { createRunner } from '../src/runs/runner.js';
import { readFrames } from './helpers/excerpt-app.js';
import { createContextApp, type ContextActor } from './helpers/context-app.js';

process.env.KNOWLEDGE_ENABLED = 'false';

type Fixture = Awaited<ReturnType<typeof createContextApp>>;
const base = '/api/account-deletion';
const password = 'Synthetic-password-2026';
const headers = {
  origin: 'http://127.0.0.1:5173',
  'x-csrf-protection': '1',
};

async function preview(f: Fixture, actor: ContextActor) {
  const response = await f.call(actor, 'POST', `${base}/preview`, {});
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers['cache-control'], 'no-store');
  return response.json<AccountDeletionPreview>();
}

function confirm(
  f: Fixture,
  actor: ContextActor,
  { previewToken, receiptToken }: AccountDeletionPreview,
  enteredPassword = password,
) {
  return f.call(actor, 'POST', `${base}/confirm`, {
    previewToken,
    receiptToken,
    password: enteredPassword,
  });
}

const receipt = (f: Fixture, receiptToken: string) =>
  f.app.inject({
    method: 'POST',
    url: `${base}/receipt`,
    headers,
    payload: { receiptToken },
  });

const login = (f: Fixture, actor: ContextActor) =>
  f.app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers,
    payload: { email: actor.email, password },
  });

test('T15 注销清理档案、私有派生数据和全部登录，保留其他账号与共享数据', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const other = await f.actor();
  const otherChat = await f.conversation(other);
  const secondLogin = await login(f, owner);
  assert.equal(secondLogin.statusCode, 200);
  const secondCookie = secondLogin.cookies
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ');
  const second = { ...owner, cookie: secondCookie };
  const child = await f.call(owner, 'POST', '/api/children', {
    operationId: randomUUID(),
    displayName: '虚构孩子',
    age: { kind: 'manual', months: 48, observedOn: todayInShanghai() },
  });
  assert.equal(child.statusCode, 201, child.body);
  const { id: childId, version } = child.json();
  const chat = await f.call(owner, 'POST', '/api/conversations', {
    operationId: randomUUID(),
    kind: 'child',
    childId,
    childVersion: version,
    question: '怎么一起整理玩具？',
  });
  assert.equal(chat.statusCode, 201, chat.body);
  const { id: chatId } = chat.json();
  await f.conversation(owner);
  const [run] = await f.seed(owner, chatId, ['虚构源问题']);
  assert.ok(run);
  const memory = await f.call(owner, 'POST', '/api/memories', {
    operationId: randomUUID(),
    source: { conversationId: chatId, runId: run.id },
    text: '虚构偏好：一起收纳。',
  });
  assert.equal(memory.statusCode, 201, memory.body);
  await f.pool.query(
    `insert into actions (id, owner_id, child_id, conversation_id, source_run_id, source,
      subject_name, source_created_at, title, steps, conditions)
     values ($1, $2, $3, $4, $5, '{}', '虚构对象', now(), '虚构行动', '虚构步骤', '')`,
    [randomUUID(), owner.id, childId, chatId, run.id],
  );
  await f.pool.query(`insert into run_knowledge (run_id) values ($1)`, [
    run.id,
  ]);
  await f.pool.query(
    `insert into model_quota_buckets values ('synthetic-shared', 'shared', 'fixture', 'rpm', 'synthetic', 1)`,
  );
  for (const actor of [owner, other]) {
    const follow = await f.app.inject({
      method: 'PUT',
      url: '/api/follows/communication',
      headers: { ...headers, cookie: actor.cookie },
      payload: {},
    });
    assert.equal(follow.statusCode, 200, follow.body);
  }
  const plan = await preview(f, owner);
  assert.deepEqual(plan.affected, {
    profiles: 1,
    conversations: 2,
    actions: 1,
    memories: 1,
    activeRuns: 0,
    categoryFollows: 1,
    sessions: 2,
  });
  const responses = await Promise.all([
    confirm(f, owner, plan),
    confirm(f, owner, plan),
  ]);
  assert.equal(
    responses.filter(({ statusCode }) => statusCode === 200).length,
    1,
    responses.map(({ body }) => body).join('\n'),
  );
  const success = responses.find(({ statusCode }) => statusCode === 200)!;
  assert.ok(success.cookies.some(({ maxAge }) => maxAge === 0));
  assert.deepEqual(
    success.json(),
    (await receipt(f, plan.receiptToken)).json(),
  );
  assert.equal((await f.call(owner, 'GET', '/api/me')).statusCode, 401);
  assert.equal((await f.call(second, 'GET', '/api/me')).statusCode, 401);
  assert.equal((await login(f, owner)).statusCode, 401);
  assert.deepEqual((await f.call(other, 'GET', '/api/follows')).json(), [
    'communication',
  ]);
  assert.equal(
    (await f.call(other, 'GET', `/api/conversations/${otherChat}`)).statusCode,
    200,
  );

  for (const table of [
    'profiles',
    'conversations',
    'runs',
    'actions',
    'memories',
    'memory_operations',
    'conversation_backgrounds',
    'category_follows',
  ])
    assert.equal(
      (
        await f.pool.query(`select 1 from ${table} where owner_id = $1`, [
          owner.id,
        ])
      ).rowCount,
      0,
      table,
    );
  for (const table of ['session', 'account'])
    assert.equal(
      (
        await f.pool.query(`select 1 from ${table} where user_id = $1`, [
          owner.id,
        ])
      ).rowCount,
      0,
      table,
    );
  assert.equal(
    (
      await f.pool.query('select 1 from run_knowledge where run_id = $1', [
        run.id,
      ])
    ).rowCount,
    0,
  );
  assert.equal(
    (
      await f.pool.query('select 1 from model_quota_buckets where id = $1', [
        'synthetic-shared',
      ])
    ).rowCount,
    1,
  );
  assert.deepEqual(f.counts, { summaries: 0, answers: 0 });
  const registration = await f.app.inject({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    headers,
    payload: { name: '新的虚构账号', email: owner.email, password },
  });
  assert.equal(registration.statusCode, 200, registration.body);
  assert.notEqual(registration.json().user.id, owner.id);
});

test('T15 注销鉴权、预览范围变化、回执保密及密码限额', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const other = await f.actor();
  const plan = await preview(f, owner);
  assert.equal((await receipt(f, plan.receiptToken)).statusCode, 404);
  assert.equal((await confirm(f, other, plan)).statusCode, 409);
  assert.equal(
    (await receipt(f, randomBytes(32).toString('hex'))).statusCode,
    404,
  );
  const forbidden = await f.app.inject({
    method: 'POST',
    url: `${base}/confirm`,
    headers: {
      ...headers,
      origin: 'https://other.invalid',
      cookie: owner.cookie,
    },
    payload: {
      password,
      previewToken: plan.previewToken,
      receiptToken: plan.receiptToken,
    },
  });
  assert.equal(forbidden.statusCode, 403);
  await f.conversation(owner);
  assert.equal((await confirm(f, owner, plan)).statusCode, 409);
  const fresh = await preview(f, owner);
  assert.equal(
    (await confirm(f, owner, { ...fresh, receiptToken: plan.receiptToken }))
      .statusCode,
    409,
  );
  for (let attempt = 0; attempt < 3; attempt++)
    assert.equal(
      (await confirm(f, owner, fresh, '虚构错误密码')).statusCode,
      403,
    );
  assert.equal((await confirm(f, owner, fresh)).statusCode, 429);
  assert.equal((await f.call(owner, 'GET', '/api/me')).statusCode, 200);
  assert.equal((await receipt(f, fresh.receiptToken)).statusCode, 404);
});

test('T15 回执写入失败回滚注销，过期回执无法读取', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const chat = await f.conversation(owner);
  const plan = await preview(f, owner);
  await f.pool.query(
    'alter table account_deletion_receipts add constraint synthetic_failure check (false)',
  );
  assert.equal((await confirm(f, owner, plan)).statusCode, 500);
  assert.equal((await receipt(f, plan.receiptToken)).statusCode, 404);
  assert.equal(
    (await f.call(owner, 'GET', `/api/conversations/${chat}`)).statusCode,
    200,
  );
  await f.pool.query(
    'alter table account_deletion_receipts drop constraint synthetic_failure',
  );
  assert.equal((await confirm(f, owner, plan)).statusCode, 200);
  await f.pool.query(
    "update account_deletion_receipts set completed_at = now() - interval '25 hours'",
  );
  assert.equal((await receipt(f, plan.receiptToken)).statusCode, 404);
});

test('T15 注销阻断已发出的回答及后续旧会话请求', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const chat = await f.conversation(owner);
  const entered = f.hold('answer');
  const pending = f.run(owner, chat, f.payload('虚构注销前提问'));
  try {
    await Promise.race([
      entered,
      pending.then(() => assert.fail('回答过早完成')),
      delay(5000, false, { ref: false }).then(() =>
        assert.fail('等待模型替身超时'),
      ),
    ]);
    const plan = await preview(f, owner);
    assert.equal(plan.affected.activeRuns, 1);
    const response = await confirm(f, owner, plan);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(
      (
        await f.call(
          owner,
          'POST',
          `/api/conversations/${chat}/runs`,
          f.payload(),
        )
      ).statusCode,
      401,
    );
  } finally {
    f.behavior('normal');
    f.release();
  }
  const result = await pending;
  assert.ok(result.events.some(({ type }) => type === 'run.ended'));
  assert.ok(
    result.events.every(
      ({ type }) => type !== 'answer.delta' && type !== 'answer.final',
    ),
  );
  assert.deepEqual(f.counts, { summaries: 0, answers: 1 });
});

test('T15 注销撤回尚未发布的成功事件', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const chat = await f.conversation(owner);
  const [login] = (
    await f.pool.query<{ id: string }>(
      'select id from session where user_id = $1',
      [owner.id],
    )
  ).rows;
  assert.ok(login);
  const repository = runRepository(f.db, f.config);
  const runner = createRunner(repository, {
    async *generate() {
      yield { delta: '缓冲中的虚构晚到正文。' };
    },
  });
  t.after(() => runner.close());
  const { row } = await repository.create(
    owner.id,
    login.id,
    chat,
    f.payload(),
  );
  const stream = runner.stream(row);
  try {
    for (;;) {
      const item = await stream.next();
      assert.equal(item.done, false);
      if (
        readFrames(item.value).some(
          (event) =>
            event.type === 'run.activity' &&
            event.activity.kind === 'generating' &&
            event.activity.status === 'succeeded',
        )
      )
        break;
    }
    assert.equal((await repository.get(owner.id, row.id)).status, 'completed');
    assert.equal(
      (await confirm(f, owner, await preview(f, owner))).statusCode,
      200,
    );
    const late = [];
    for await (const part of stream) late.push(...readFrames(part));
    assert.ok(late.every(({ type }) => type !== 'answer.final'));
    assert.ok(late.some(({ type }) => type === 'answer.retract'));
    assert.ok(
      late.some(
        (event) =>
          event.type === 'run.ended' && event.reason === 'CONTEXT_CHANGED',
      ),
    );
  } finally {
    await stream.return(undefined);
  }
});
