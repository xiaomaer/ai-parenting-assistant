import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createContextApp } from './helpers/context-app.js';
import { readFrames } from './helpers/excerpt-app.js';
import { todayInShanghai } from '@parenting/contracts';
import { createExcerptApp } from './helpers/excerpt-app.js';
import { readModelConfig } from '../src/models/config.js';

test('T12 行动：资格、确认、独立反馈、幂等、越权和零额外调用', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const other = await f.actor();
  const conversation = await f.conversation(owner);
  const generated = await f.run(owner, conversation);
  const runId = generated.events[0]!.runId;
  assert.equal(generated.events[0]!.protocolVersion, 3);

  const call = (
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    url: string,
    payload?: object,
    who = owner,
    extra = {},
  ) =>
    f.app.inject({
      method,
      url,
      headers: {
        origin: 'http://127.0.0.1:5173',
        'x-csrf-protection': '1',
        cookie: who.cookie,
        ...extra,
      },
      ...(payload ? { payload } : {}),
    });

  const before = { ...f.counts };
  const draftResponse = await call('GET', `/api/runs/${runId}/action-draft`);
  assert.equal(draftResponse.statusCode, 200, draftResponse.body);
  const draft = draftResponse.json();
  assert.equal(
    (await f.pool.query('SELECT count(*) FROM actions')).rows[0].count,
    '0',
  );
  const input = {
    operationId: randomUUID(),
    source: draft.source,
    title: '一起滚球',
    steps: draft.steps,
    conditions: '成人陪同',
  };
  const results = await Promise.all([
    call('POST', '/api/actions', input),
    call('POST', '/api/actions', input),
  ]);
  for (const response of results)
    assert.equal(response.statusCode, 201, response.body);
  const card = results[0]!.json();
  assert.equal(results[1]!.json().id, card.id);
  assert.equal(
    (await call('POST', '/api/actions', { ...input, title: '不同内容' }))
      .statusCode,
    409,
  );
  assert.equal(
    (await call('GET', `/api/actions/${card.id}`, undefined, other)).statusCode,
    404,
  );
  assert.equal(
    (await call('GET', `/api/runs/${runId}/action-draft`, undefined, other))
      .statusCode,
    404,
  );
  assert.equal(
    (
      await call('POST', '/api/actions', {
        ...input,
        operationId: randomUUID(),
        ownerId: other.id,
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (await f.app.inject({ method: 'GET', url: '/api/actions' })).statusCode,
    401,
  );
  assert.equal(
    (
      await f.app.inject({
        method: 'POST',
        url: '/api/actions',
        headers: { origin: 'http://127.0.0.1:5173', cookie: owner.cookie },
        payload: input,
      })
    ).statusCode,
    403,
  );
  const feedback = {
    operationId: randomUUID(),
    expectedVersion: 1,
    attempt: 'tried',
    helpfulness: null,
    reason: '',
  };
  const feedbackResult = await call(
    'PUT',
    `/api/actions/${card.id}/feedback`,
    feedback,
  );
  assert.equal(feedbackResult.statusCode, 200, feedbackResult.body);
  assert.deepEqual(feedbackResult.json().feedback, {
    attempt: 'tried',
    helpfulness: null,
    reason: '',
  });
  assert.equal(
    (await call('PUT', `/api/actions/${card.id}/feedback`, feedback)).json()
      .version,
    2,
  );
  assert.equal(
    (
      await call('PATCH', `/api/actions/${card.id}`, {
        operationId: randomUUID(),
        expectedVersion: 1,
        title: '修改',
        steps: '保留',
        conditions: '',
      })
    ).statusCode,
    409,
  );
  const edited = await call('PATCH', `/api/actions/${card.id}`, {
    operationId: randomUUID(),
    expectedVersion: 2,
    title: '修改',
    steps: '先邀请再滚球',
    conditions: '',
  });
  assert.equal(edited.json().version, 3, edited.body);
  const continuation = await call('POST', `/api/actions/${card.id}/continue`, {
    expectedVersion: 3,
    expectedConversationVersion: 1,
    excerpt: '先邀请再滚球',
    feedbackFields: ['attempt'],
  });
  assert.equal(continuation.statusCode, 200, continuation.body);
  assert.equal(continuation.json().state, 'ready');
  assert.deepEqual(f.counts, before);
  const next = await f.run(owner, conversation, {
    operationId: randomUUID(),
    expectedVersion: 1,
    message: '材料不方便，怎样调整？',
    actionContext: continuation.json().actionContext,
  });
  assert.equal(next.events.at(-1)?.type, 'run.ended', next.response.body);
  assert.ok(JSON.stringify(f.bodies.at(-1)).includes('先邀请再滚球'));
  assert.equal(JSON.stringify(f.bodies.at(-1)).includes('私有原因'), false);
  const list = await call('GET', '/api/actions?limit=1&offset=0');
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().items[0].steps, '先邀请再滚球');
  assert.equal(list.json().items[0].feedback.helpfulness, null);
  const concurrent = await Promise.all(
    ['并发编辑甲', '并发编辑乙'].map((title) =>
      call('PATCH', `/api/actions/${card.id}`, {
        operationId: randomUUID(),
        expectedVersion: 3,
        title,
        steps: '并发编辑后的步骤',
        conditions: '',
      }),
    ),
  );
  assert.deepEqual(
    concurrent.map((response) => response.statusCode).sort(),
    [200, 409],
  );
  const old = await f.seed(owner, conversation, ['旧原型不能保存']);
  assert.equal(
    (await call('GET', `/api/runs/${old[0]!.id}/action-draft`)).statusCode,
    409,
  );
});

test('T12 背景确认：临时年龄、原子屏障、重复确认和旧历史只读', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const conversation = await f.conversation(owner);
  const generated = await f.run(owner, conversation);
  const draft = (
    await f.call(
      owner,
      'GET',
      `/api/runs/${generated.events[0]!.runId}/action-draft`,
    )
  ).json();
  const cardResponse = await f.call(owner, 'POST', '/api/actions', {
    operationId: randomUUID(),
    source: draft.source,
    title: '轮流',
    steps: draft.steps,
    conditions: '',
  });
  assert.equal(cardResponse.statusCode, 201, cardResponse.body);
  const card = cardResponse.json();
  const oldDay = new Date(Date.now() - 86400000);
  const age = {
    kind: 'manual',
    months: 51,
    observedOn: todayInShanghai(oldDay),
  };
  await f.pool.query('UPDATE conversations SET age=$2 WHERE id=$1', [
    conversation,
    JSON.stringify(age),
  ]);
  const body = {
    expectedVersion: 1,
    expectedConversationVersion: 1,
    excerpt: '轮流活动',
    feedbackFields: [],
  };
  const preview = await f.call(
    owner,
    'POST',
    `/api/actions/${card.id}/continue`,
    body,
  );
  assert.equal(preview.json().state, 'confirmation_required', preview.body);
  assert.equal(
    (await f.call(owner, 'GET', `/api/conversations/${conversation}`)).json()
      .version,
    1,
  );
  const confirmation = {
    ...body,
    confirmation: {
      operationId: randomUUID(),
      age: { kind: 'manual', months: 52, observedOn: todayInShanghai() },
    },
  };
  const confirmed = await f.call(
    owner,
    'POST',
    `/api/actions/${card.id}/continue`,
    confirmation,
  );
  assert.equal(confirmed.statusCode, 200, confirmed.body);
  assert.equal(confirmed.json().expectedConversationVersion, 2);
  assert.equal(
    (
      await f.call(
        owner,
        'POST',
        `/api/actions/${card.id}/continue`,
        confirmation,
      )
    ).json().expectedConversationVersion,
    2,
  );
  const detail = (
    await f.call(owner, 'GET', `/api/conversations/${conversation}`)
  ).json();
  assert.equal(detail.age.months, 52);
  assert.ok(detail.backgroundStartedAt);
  const history = await f.call(
    owner,
    'GET',
    `/api/conversations/${conversation}/messages`,
  );
  assert.equal(history.json().items[0].background.readOnly, true, history.body);
  const oldEdit = await f.call(
    owner,
    'POST',
    `/api/conversations/${conversation}/runs`,
    {
      operationId: randomUUID(),
      expectedVersion: 2,
      message: '尝试编辑旧背景',
      replacesRunId: generated.events[0]!.runId,
      expectedHeadId: generated.events[0]!.runId,
    },
  );
  assert.equal(oldEdit.statusCode, 409);
  const next = await f.call(
    owner,
    'POST',
    `/api/conversations/${conversation}/runs`,
    {
      operationId: randomUUID(),
      expectedVersion: 2,
      message: '请按当前年龄调整',
      actionContext: confirmed.json().actionContext,
    },
  );
  const events = readFrames(next.body);
  assert.equal(events.at(-1)?.type, 'run.ended', next.body);
  assert.equal(
    events.find((event) => event.type === 'answer.final')?.result.saveAllowed,
    true,
  );
});

test('T12 知识回答：附件不进入检索，未引用依赖撤下影响新背景与派生结果', async (t) => {
  const inputs: string[] = [];
  const f = await createExcerptApp(
    t,
    {
      ...readModelConfig({ MODEL_MODE: 'fixture' }),
      mode: 'google',
      apiKey: 'synthetic',
      rpm: 1000,
      tpm: 50000000,
    },
    {
      async *generate(input, _signal, usage) {
        assert.ok(typeof input !== 'string');
        inputs.push(JSON.stringify(input));
        yield { delta: '成人陪同，先邀请再轮流滚球。[cite:K1]' };
        await usage({ inputTokens: 10, outputTokens: 10 });
      },
    },
  );
  const queries: string[] = [];
  const embed = f.knowledge.embed;
  f.knowledge.embed = async (...args) => {
    queries.push(args[0]);
    return embed(...args);
  };
  await f.seed('t12-card-one');
  await f.seed('t12-card-two', '自编测试：成人陪同并尊重暂停，保持活动轻松。');
  const conversation = await f.conversation();
  const generated = readFrames(
    (
      await f.call(
        'POST',
        `/api/conversations/${conversation}/runs`,
        f.request(),
      )
    ).body,
  );
  const runId = generated[0]!.runId;
  const final = generated.find((event) => event.type === 'answer.final');
  assert.ok(final?.result.answerType === 'knowledge-chat');
  assert.equal(final.result.policyVersion, 'knowledge-enhanced-v2');
  const draft = (await f.call('GET', `/api/runs/${runId}/action-draft`)).json();
  const previewSteps = `${'步骤'.repeat(79)}先👩‍👧`;
  const savedSteps = `${previewSteps}详情中的剩余步骤`;
  const cardResponse = await f.call('POST', '/api/actions', {
    operationId: randomUUID(),
    source: draft.source,
    title: '历史滚球',
    steps: savedSteps,
    conditions: '仅在详情返回的条件',
  });
  assert.equal(cardResponse.statusCode, 201, cardResponse.body);
  const card = cardResponse.json();
  const list = await f.call('GET', '/api/actions');
  assert.equal(list.statusCode, 200, list.body);
  const [preview] = list.json().items;
  assert.equal(preview.sourceState, 'available');
  assert.equal(preview.steps, previewSteps);
  assert.equal(preview.conditions, '');
  assert.deepEqual(preview.references, []);
  const detailResponse = await f.call('GET', `/api/actions/${card.id}`);
  assert.equal(detailResponse.statusCode, 200, detailResponse.body);
  const detail = detailResponse.json();
  assert.equal(detail.steps, savedSteps);
  assert.equal(detail.conditions, '仅在详情返回的条件');
  assert.ok(detail.references.length > 0);
  const selected = '本次特定行动摘录，不得进入知识查询';
  const context = {
    actionId: card.id,
    expectedVersion: 1,
    excerpt: selected,
    feedbackFields: [],
  };
  // 显式换到新背景，源回答依然作为历史行动可核验。
  const confirmed = await f.call('POST', `/api/actions/${card.id}/continue`, {
    expectedVersion: 1,
    expectedConversationVersion: 1,
    excerpt: selected,
    feedbackFields: [],
    confirmation: {
      operationId: randomUUID(),
      age: { kind: 'manual', months: 31, observedOn: todayInShanghai() },
    },
  });
  assert.equal(confirmed.statusCode, 200, confirmed.body);
  const next = readFrames(
    (
      await f.call('POST', `/api/conversations/${conversation}/runs`, {
        operationId: randomUUID(),
        expectedVersion: 2,
        message: '轮流游戏怎样调整？',
        actionContext: context,
      })
    ).body,
  );
  assert.ok(next.some((event) => event.type === 'answer.final'));
  assert.ok(inputs.at(-1)!.includes(selected));
  assert.ok(queries.every((query) => !query.includes(selected)));
  const sourceIds = (
    await f.pool.query('SELECT snapshot FROM run_knowledge WHERE run_id=$1', [
      runId,
    ])
  ).rows[0].snapshot.chunks;
  const citedId = final.result.citations[0]!.referenceId;
  const uncited = sourceIds.find(
    (chunk: { id: string }) => chunk.id !== citedId,
  );
  assert.ok(uncited);
  await f.sources.withdraw(uncited.sourceId, 1, '虚构撤下测试');
  const invalidList = await f.call('GET', '/api/actions');
  assert.equal(invalidList.statusCode, 200, invalidList.body);
  const [invalidPreview] = invalidList.json().items;
  assert.equal(invalidPreview.sourceState, 'needs_review');
  assert.equal(invalidPreview.steps, '');
  const invalid = (await f.call('GET', `/api/actions/${card.id}`)).json();
  assert.equal(invalid.sourceState, 'needs_review');
  assert.equal(invalid.steps, '');
  assert.equal(invalid.title, '待复核的历史行动');
  assert.deepEqual(invalid.references, []);
  const derivative = (
    await f.call('GET', `/api/runs/${next[0]!.runId}`)
  ).json();
  assert.equal(derivative.result, null);
  assert.equal(
    (
      await f.pool.query('SELECT action_payload FROM runs WHERE id=$1', [
        next[0]!.runId,
      ])
    ).rows[0].action_payload,
    null,
  );
  assert.equal(
    (
      await f.call('POST', `/api/actions/${card.id}/continue`, {
        expectedVersion: 1,
        expectedConversationVersion: 3,
        excerpt: selected,
        feedbackFields: [],
      })
    ).statusCode,
    409,
  );
});

test('T12 兼容main允许的已提供但无直接引用结果，保存后仍保持全部来源依赖', async (t) => {
  const f = await createExcerptApp(
    t,
    {
      ...readModelConfig({ MODEL_MODE: 'fixture' }),
      mode: 'google',
      apiKey: 'synthetic',
      rpm: 1000,
      tpm: 50000000,
    },
    {
      async *generate() {
        yield { delta: '通用建议：观察是否愿意参与，可以随时暂停。' };
      },
    },
  );
  await f.seed('t12-no-inline-citation');
  const conversation = await f.conversation();
  const events = readFrames(
    (
      await f.call(
        'POST',
        `/api/conversations/${conversation}/runs`,
        f.request(),
      )
    ).body,
  );
  const runId = events[0]!.runId;
  const view = (await f.call('GET', `/api/runs/${runId}`)).json();
  assert.equal(view.result.knowledgeProvided, true);
  assert.deepEqual(view.result.citations, []);
  assert.deepEqual(view.references, []);
  const draft = (await f.call('GET', `/api/runs/${runId}/action-draft`)).json();
  assert.equal(draft.knowledgeUsed, true);
  const created = await f.call('POST', '/api/actions', {
    operationId: randomUUID(),
    source: draft.source,
    title: '保留无行内引用回答',
    steps: draft.steps,
    conditions: '',
  });
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.json().sourceState, 'available');
  assert.deepEqual(created.json().references, []);
  await f.sources.withdraw('t12-no-inline-citation', 1, '兼容性撤下测试');
  const invalid = (
    await f.call('GET', `/api/actions/${created.json().id}`)
  ).json();
  assert.equal(invalid.sourceState, 'needs_review');
  assert.equal(invalid.steps, '');
});

test('T12 带入后修改卡片，等待中的回答撤回，迟到结果不能成功', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const conversation = await f.conversation(owner);
  const generated = await f.run(owner, conversation);
  const draft = (
    await f.call(
      owner,
      'GET',
      `/api/runs/${generated.events[0]!.runId}/action-draft`,
    )
  ).json();
  const card = (
    await f.call(owner, 'POST', '/api/actions', {
      operationId: randomUUID(),
      source: draft.source,
      title: '测试',
      steps: draft.steps,
      conditions: '',
    })
  ).json();
  const entered = f.hold('answer');
  const pending = f.run(owner, conversation, {
    operationId: randomUUID(),
    expectedVersion: 1,
    message: '请继续调整',
    actionContext: {
      actionId: card.id,
      expectedVersion: 1,
      excerpt: '轮流',
      feedbackFields: [],
    },
  });
  await entered;
  try {
    const blocked = await f.call(
      owner,
      'POST',
      `/api/actions/${card.id}/continue`,
      {
        expectedVersion: 1,
        expectedConversationVersion: 1,
        excerpt: '轮流',
        feedbackFields: [],
      },
    );
    assert.equal(blocked.statusCode, 409);
    const updated = await f.app.inject({
      method: 'PATCH',
      url: `/api/actions/${card.id}`,
      headers: {
        origin: 'http://127.0.0.1:5173',
        'x-csrf-protection': '1',
        cookie: owner.cookie,
      },
      payload: {
        operationId: randomUUID(),
        expectedVersion: 1,
        title: '修改了',
        steps: '新的步骤',
        conditions: '',
      },
    });
    assert.equal(updated.statusCode, 200, updated.body);
  } finally {
    f.release();
  }
  const result = await pending;
  assert.ok(!result.events.some((event) => event.type === 'answer.final'));
  assert.ok(!result.events.some((event) => event.type === 'answer.delta'));
  assert.equal(
    (await f.call(owner, 'GET', `/api/runs/${result.events[0]!.runId}`)).json()
      .reason,
    'CONTEXT_CHANGED',
  );
});

test('T12 最新档案与跨月生日：同一会话确认后使用新月龄，旧摘要不回流', async (t) => {
  const f = await createContextApp(t);
  const owner = await f.actor();
  const birthDate = '2024-12-11';
  const childResponse = await f.call(owner, 'POST', '/api/children', {
    operationId: randomUUID(),
    displayName: '虚构孩子旧昵称',
    age: { kind: 'birthDate', birthDate },
  });
  assert.equal(childResponse.statusCode, 201, childResponse.body);
  const child = childResponse.json();
  const conversationResponse = await f.call(
    owner,
    'POST',
    '/api/conversations',
    {
      operationId: randomUUID(),
      kind: 'child',
      childId: child.id,
      childVersion: 1,
      question: '轮流游戏',
    },
  );
  const conversation = conversationResponse.json().id;
  await f.pool.query(
    'UPDATE conversations SET created_at=$2,history_start_at=$2 WHERE id=$1',
    [conversation, new Date('2026-11-11T00:00:00.000Z')],
  );
  await f.seed(owner, conversation);
  // seed 助手设置测试时间，恢复本例的原背景建立日期。
  await f.pool.query('UPDATE conversations SET created_at=$2 WHERE id=$1', [
    conversation,
    new Date('2026-11-11T00:00:00.000Z'),
  ]);
  const generated = await f.run(owner, conversation);
  assert.equal(f.counts.summaries, 1);
  const draft = (
    await f.call(
      owner,
      'GET',
      `/api/runs/${generated.events[0]!.runId}/action-draft`,
    )
  ).json();
  assert.equal(draft.age.kind, 'manual');
  assert.equal(draft.age.months, 23);
  const cardResponse = await f.call(owner, 'POST', '/api/actions', {
    operationId: randomUUID(),
    source: draft.source,
    title: '本次行动',
    steps: draft.steps,
    conditions: '',
  });
  assert.equal(cardResponse.statusCode, 201, cardResponse.body);
  const card = cardResponse.json();
  const update = await f.app.inject({
    method: 'PATCH',
    url: `/api/children/${child.id}`,
    headers: {
      origin: 'http://127.0.0.1:5173',
      'x-csrf-protection': '1',
      cookie: owner.cookie,
    },
    payload: {
      expectedVersion: 1,
      displayName: '虚构孩子新昵称',
      age: { kind: 'birthDate', birthDate },
    },
  });
  assert.equal(update.statusCode, 200, update.body);
  const body = {
    expectedVersion: 1,
    expectedConversationVersion: 1,
    excerpt: '轮流活动',
    feedbackFields: [],
  };
  const preview = (
    await f.call(owner, 'POST', `/api/actions/${card.id}/continue`, body)
  ).json();
  assert.equal(preview.state, 'confirmation_required');
  assert.equal(preview.childVersion, 2);
  const stale = await f.call(
    owner,
    'POST',
    `/api/actions/${card.id}/continue`,
    {
      ...body,
      confirmation: {
        operationId: randomUUID(),
        expectedChildVersion: 1,
        age: { kind: 'birthDate', birthDate },
      },
    },
  );
  assert.equal(stale.statusCode, 409);
  const confirmed = await f.call(
    owner,
    'POST',
    `/api/actions/${card.id}/continue`,
    {
      ...body,
      confirmation: {
        operationId: randomUUID(),
        expectedChildVersion: 2,
        age: { kind: 'birthDate', birthDate },
      },
    },
  );
  assert.equal(confirmed.statusCode, 200, confirmed.body);
  assert.equal(
    (
      await f.pool.query(
        'SELECT count(*) FROM conversation_summaries WHERE conversation_id=$1',
        [conversation],
      )
    ).rows[0].count,
    '0',
  );
  const next = await f.run(owner, conversation, {
    operationId: randomUUID(),
    expectedVersion: 2,
    message: '请按现在的年龄调整',
    actionContext: confirmed.json().actionContext,
  });
  assert.ok(
    next.events.some((event) => event.type === 'answer.final'),
    next.response.body,
  );
  const outbound = JSON.stringify(f.bodies.at(-1));
  assert.match(outbound, /24.*个月|24.*月龄/);
  assert.equal(outbound.includes(birthDate), false);
  assert.equal(outbound.includes('虚构孩子新昵称'), false);
  assert.equal(outbound.includes('只有十分钟'), false);
  assert.equal(f.counts.summaries, 1);
});

test('T12 创建故障事务回滚；来源撤下和确认保存竞争不留可用失效副本', async (t) => {
  const f = await createExcerptApp(t, {
    ...readModelConfig({ MODEL_MODE: 'fixture' }),
    mode: 'google',
    apiKey: 'synthetic',
    rpm: 1000,
    tpm: 50000000,
  });
  await f.seed('t12-race-card');
  const conversation = await f.conversation();
  const response = readFrames(
    (
      await f.call(
        'POST',
        `/api/conversations/${conversation}/runs`,
        f.request(),
      )
    ).body,
  );
  const draft = (
    await f.call('GET', `/api/runs/${response[0]!.runId}/action-draft`)
  ).json();
  const body = {
    operationId: randomUUID(),
    source: draft.source,
    title: '事务测试',
    steps: draft.steps,
    conditions: '',
  };
  await f.pool.query(
    "CREATE FUNCTION t12_reject_operation() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'synthetic-failure'; END; $$ LANGUAGE plpgsql; CREATE TRIGGER t12_reject_operation BEFORE INSERT ON action_operations FOR EACH ROW EXECUTE FUNCTION t12_reject_operation();",
  );
  assert.equal((await f.call('POST', '/api/actions', body)).statusCode, 500);
  assert.equal(
    (await f.pool.query('SELECT count(*) FROM actions')).rows[0].count,
    '0',
  );
  await f.pool.query(
    'DROP TRIGGER t12_reject_operation ON action_operations; DROP FUNCTION t12_reject_operation();',
  );
  const [save] = await Promise.all([
    f.call('POST', '/api/actions', body),
    f.sources.withdraw('t12-race-card', 1, '虚构并发撤下'),
  ]);
  assert.ok([201, 409].includes(save.statusCode), save.body);
  if (save.statusCode === 201) {
    const card = (await f.call('GET', `/api/actions/${save.json().id}`)).json();
    assert.equal(card.sourceState, 'needs_review');
    assert.equal(card.steps, '');
    assert.deepEqual(card.references, []);
  }
  assert.equal(
    (
      await f.call('POST', '/api/actions', {
        ...body,
        operationId: randomUUID(),
      })
    ).statusCode,
    409,
  );
});
