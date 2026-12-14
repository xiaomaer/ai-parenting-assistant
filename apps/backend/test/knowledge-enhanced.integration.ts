import assert from 'node:assert/strict';
import test from 'node:test';
import { createContextApp } from './helpers/context-app.js';
import { createExcerptApp, readFrames } from './helpers/excerpt-app.js';
import { runRepository } from '../src/runs/repository.js';
import { randomUUID } from 'node:crypto';
import { readModelConfig } from '../src/models/config.js';

test('过程历史：真实生成终结过程、越权拒绝、旧记录不回填', async (t) => {
  const fixture = await createContextApp(t);
  const owner = await fixture.actor();
  const other = await fixture.actor();
  const conversation = await fixture.conversation(owner);
  const run = await fixture.run(owner, conversation);
  const id = run.events[0]!.runId;
  const repository = runRepository(fixture.db, fixture.config);
  const view = await repository.get(owner.id, id);
  assert.equal(view.status, 'completed', run.response.body);
  assert.ok(view.activity?.length);
  assert.ok(view.activity.every((item) => item.status !== 'running'));
  await assert.rejects(repository.get(other.id, id));
  const seeded = await fixture.seed(owner, conversation, ['虚构旧输入']);
  assert.deepEqual(
    (await repository.get(owner.id, seeded[0]!.id)).activity,
    [],
  );
});

test('B 策略：命中、无命中、实际引用子集及完整依赖', async (t) => {
  const fixture = await createExcerptApp(t, undefined, {
    async *generate(input, _signal, onUsage) {
      if (typeof input === 'string') throw new Error('要求真实聊天输入');
      const parts = input.knowledge?.length
        ? [
            '根据资料可以轮流。',
            '[ci',
            'te:K1',
            ']\n\n**通用',
            '建议：**可以停顿一下。[cite:K2]',
          ]
        : ['通用建议：可以先补充想讨论的活动。'];
      for (const delta of parts) yield { delta };
      await onUsage({ inputTokens: 10, outputTokens: 10 });
    },
  });
  await fixture.seed('enhanced-card-a');
  await fixture.seed(
    'enhanced-card-b',
    '自编虚构活动，成人轮流并尊重孩子停止。',
  );
  await fixture.seed('enhanced-card-c', '自编虚构第三张活动卡，保持短轮次。');
  const conversation = await fixture.conversation();
  const response = await fixture.call(
    'POST',
    `/api/conversations/${conversation}/runs`,
    fixture.request(),
  );
  const events = readFrames(response.body);
  const final = events.find((event) => event.type === 'answer.final');
  assert.ok(
    final && final.result.answerType === 'knowledge-chat',
    response.body,
  );
  assert.equal(
    final.result.text,
    '根据资料可以轮流。[1]\n\n**通用建议：**可以停顿一下。',
  );
  assert.equal(final.result.citations.length, 1);
  assert.deepEqual(
    events.flatMap((event) =>
      event.type === 'answer.citation' ? [event.citation] : [],
    ),
    final.result.citations,
  );
  const stored = await fixture.call('GET', `/api/runs/${events[0]!.runId}`);
  assert.equal(stored.json().references.length, 1);
  assert.deepEqual(stored.json().result.citations, final.result.citations);
  assert.equal(stored.json().knowledge.state, 'verified');
  const binding = await fixture.pool.query(
    'SELECT snapshot FROM run_knowledge WHERE run_id=$1',
    [events[0]!.runId],
  );
  assert.equal(binding.rows[0].snapshot.chunks.length, 3);
  const emptyConversation = await fixture.conversation(80);
  const empty = await fixture.call(
    'POST',
    `/api/conversations/${emptyConversation}/runs`,
    fixture.request('怎样交流？'),
  );
  const emptyEvents = readFrames(empty.body);
  const emptyFinal = emptyEvents.find((event) => event.type === 'answer.final');
  assert.ok(
    emptyFinal && emptyFinal.result.answerType === 'knowledge-chat',
    empty.body,
  );
  assert.equal(emptyFinal.result.retrievalStatus, 'empty');
  const emptyView = await fixture.call(
    'GET',
    `/api/runs/${emptyEvents[0]!.runId}`,
  );
  assert.equal(emptyView.json().knowledge.state, 'not_used');
  assert.equal(
    (
      await fixture.pool.query('SELECT * FROM run_knowledge WHERE run_id=$1', [
        emptyEvents[0]!.runId,
      ])
    ).rowCount,
    0,
  );
});

test('知识生成首预留超额保持limited，不重置预算或调用模型', async (t) => {
  const fixture = await createExcerptApp(t, {
    ...readModelConfig({ MODEL_MODE: 'fixture' }),
    mode: 'google',
    apiKey: 'synthetic',
    rpm: 1,
    tpm: 2_000_000,
  });
  await fixture.seed('quota-boundary');
  const first = readFrames(
    (
      await fixture.call(
        'POST',
        `/api/conversations/${await fixture.conversation()}/runs`,
        fixture.request(),
      )
    ).body,
  );
  assert.ok(first.some((event) => event.type === 'answer.final'));
  const second = readFrames(
    (
      await fixture.call(
        'POST',
        `/api/conversations/${await fixture.conversation()}/runs`,
        fixture.request(),
      )
    ).body,
  );
  assert.deepEqual(second.at(-1), {
    ...second.at(-1),
    status: 'limited',
    reason: 'UPSTREAM_LIMITED',
  });
  assert.equal(fixture.counts.generations, 1);
  assert.ok(!second.some((event) => event.type === 'answer.final'));
});

test('合法空依赖仍能作有限用户锚点，墓碑优先且历史正文不进入检索', async (t) => {
  const inputs: string[] = [];
  const fixture = await createExcerptApp(t);
  fixture.knowledge.embed = async (text) => {
    inputs.push(text);
    return (await import('./helpers/knowledge-database.js')).testVector();
  };
  const id = await fixture.conversation();
  const firstQuestion = '两岁半不愿轮流滚球怎么办？';
  await fixture.call(
    'POST',
    `/api/conversations/${id}/runs`,
    fixture.request(firstQuestion),
  );
  const second = readFrames(
    (
      await fixture.call(
        'POST',
        `/api/conversations/${id}/runs`,
        fixture.request('那怎么办？'),
      )
    ).body,
  );
  assert.ok(second.some((event) => event.type === 'answer.final'));
  assert.equal(inputs.length, 2);
  assert.match(inputs[1]!, /此前用户问题/);
  assert.ok(inputs[1]!.includes(firstQuestion.replace('？', '?')));
  assert.ok(!inputs[1]!.includes('通用建议'));
  await fixture.pool.query(
    "INSERT INTO run_knowledge(run_id,invalidated_at,reason) VALUES($1,now(),'CONTEXT_RESET')",
    [second[0]!.runId],
  );
  const view = (
    await fixture.call('GET', `/api/runs/${second[0]!.runId}`)
  ).json();
  assert.equal(view.result, null);
  assert.equal(view.knowledge.state, 'invalidated');
  const third = readFrames(
    (
      await fixture.call(
        'POST',
        `/api/conversations/${id}/runs`,
        fixture.request('那怎么办？'),
      )
    ).body,
  );
  assert.equal(inputs.length, 2);
  assert.ok(
    third.some(
      (event) =>
        event.type === 'run.ended' &&
        event.reason === 'KNOWLEDGE_NEEDS_CONTEXT',
    ),
  );
});

test('历史生成上下文不放行缺失知识绑定或已失效的空依赖结果', async (t) => {
  const messages: string[][] = [];
  const fixture = await createExcerptApp(t, undefined, {
    async *generate(input) {
      assert.ok(typeof input !== 'string');
      messages.push(input.messages.map((message) => message.content));
      yield {
        delta: input.knowledge?.length
          ? '根据资料轮流。[cite:K1]'
          : '通用建议：补充背景。',
      };
    },
  });
  await fixture.seed('history-dependency');
  const id = await fixture.conversation();

  const run = async (conversation: string, question: string) =>
    readFrames(
      (
        await fixture.call(
          'POST',
          `/api/conversations/${conversation}/runs`,
          fixture.request(question),
        )
      ).body,
    );

  const first = await run(id, '历史问题需要排除');
  await fixture.pool.query('DELETE FROM run_knowledge WHERE run_id=$1', [
    first[0]!.runId,
  ]);
  await run(id, '新的明确问题');
  assert.deepEqual(messages.at(-1), ['新的明确问题']);
  const emptyId = await fixture.conversation(80);
  const empty = await run(emptyId, '无资料历史需要排除');
  await fixture.pool.query(
    "INSERT INTO run_knowledge(run_id,invalidated_at,reason) VALUES($1,now(),'CONTEXT_RESET')",
    [empty[0]!.runId],
  );
  await run(emptyId, '新的明确通用问题');
  assert.deepEqual(messages.at(-1), ['新的明确通用问题']);
});

test('0011 显式迁移 SQL 升级已有旧记录，数组边界拒绝无界过程', async (t) => {
  const { readFile } = await import('node:fs/promises');
  const fixture = await createContextApp(t);
  const owner = await fixture.actor();
  const conversation = await fixture.conversation(owner);
  const seeded = await fixture.seed(owner, conversation, [
    '迁移前的已完成旧记录',
    '迁移前的失败旧记录',
    '迁移前的取消旧记录',
  ]);
  await fixture.pool.query(
    "UPDATE runs SET status='failed', reason='INTERRUPTED', result=null WHERE id=$1",
    [seeded[1]!.id],
  );
  await fixture.pool.query(
    "UPDATE runs SET status='cancelled', reason='USER_CANCELLED', result=null WHERE id=$1",
    [seeded[2]!.id],
  );
  await fixture.pool.query('ALTER TABLE runs DROP COLUMN activity');
  await fixture.pool.query(
    await readFile(
      new URL('../src/db/migrations/0011_run_activity.sql', import.meta.url),
      'utf8',
    ),
  );
  assert.deepEqual(
    (
      await fixture.pool.query('SELECT activity FROM runs WHERE id=$1', [
        seeded[0]!.id,
      ])
    ).rows[0].activity,
    [],
  );
  for (const row of seeded) {
    const view = await runRepository(fixture.db, fixture.config).get(
      owner.id,
      row.id,
    );
    assert.deepEqual(view.activity, []);
  }
  await assert.rejects(
    fixture.pool.query('UPDATE runs SET activity=$2 WHERE id=$1', [
      seeded[0]!.id,
      JSON.stringify(Array(33).fill({})),
    ]),
  );
  await assert.rejects(
    fixture.pool.query("UPDATE runs SET activity='{}'::jsonb WHERE id=$1", [
      seeded[0]!.id,
    ]),
  );
});

test('错误引用撤回正文；生成中取消保留已完成步骤并关闭活动步骤', async (t) => {
  let mode = 'invalid';

  let entered = () => {};

  let release = () => {};

  const fixture = await createExcerptApp(t, undefined, {
    async *generate() {
      yield { delta: '临时正文' };
      if (mode === 'invalid') yield { delta: '[cite:K9]' };
      else {
        entered();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        yield { delta: '[cite:K1]' };
      }
    },
  });
  await fixture.seed('lifecycle-card');
  const invalidId = await fixture.conversation();
  const invalid = readFrames(
    (
      await fixture.call(
        'POST',
        `/api/conversations/${invalidId}/runs`,
        fixture.request(),
      )
    ).body,
  );
  assert.ok(invalid.some((event) => event.type === 'answer.retract'));
  assert.ok(!invalid.some((event) => event.type === 'answer.final'));
  mode = 'hold';
  const id = await fixture.conversation();
  const waiting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const response = fixture.call(
    'POST',
    `/api/conversations/${id}/runs`,
    fixture.request(),
  );
  await waiting;
  try {
    const row = (
      await fixture.pool.query('SELECT id FROM runs WHERE conversation_id=$1', [
        id,
      ])
    ).rows[0];
    await fixture.call('POST', `/api/runs/${row.id}/cancel`, {});
    const events = readFrames((await response).body);
    assert.ok(events.some((event) => event.type === 'answer.retract'));
    assert.ok(!events.some((event) => event.type === 'answer.final'));
    const stored = (await fixture.call('GET', `/api/runs/${row.id}`)).json();
    assert.equal(stored.status, 'cancelled');
    assert.ok(
      stored.activity.some(
        (item: { status: string }) => item.status === 'succeeded',
      ),
    );
    assert.ok(
      stored.activity.some(
        (item: { status: string }) => item.status === 'cancelled',
      ),
    );
    assert.ok(
      stored.activity.every(
        (item: { status: string }) => item.status !== 'running',
      ),
    );
  } finally {
    release();
  }
});

test('未引用但已提供的来源撤下也隐藏回答并清理过程，全部未引用仍绑定依赖', async (t) => {
  let cite = true;
  const fixture = await createExcerptApp(t, undefined, {
    async *generate() {
      yield {
        delta: cite ? '资料说明。[cite:K1]' : '通用建议：补充活动背景。',
      };
    },
  });
  await fixture.seed('provided-a');
  await fixture.seed('provided-b', '自编虚构另一条活动规则。');
  const id = await fixture.conversation();
  const first = readFrames(
    (
      await fixture.call(
        'POST',
        `/api/conversations/${id}/runs`,
        fixture.request(),
      )
    ).body,
  );
  const runId = first[0]!.runId;
  const final = first.find((event) => event.type === 'answer.final');
  assert.ok(final?.result.answerType === 'knowledge-chat');
  const snapshot = (
    await fixture.pool.query(
      'SELECT snapshot FROM run_knowledge WHERE run_id=$1',
      [runId],
    )
  ).rows[0].snapshot;
  const citedId = final.result.citations[0]!.referenceId;
  const uncited = snapshot.chunks.find(
    (chunk: { id: string }) => chunk.id !== citedId,
  );
  cite = false;
  const second = readFrames(
    (
      await fixture.call(
        'POST',
        `/api/conversations/${await fixture.conversation()}/runs`,
        fixture.request(),
      )
    ).body,
  );
  const secondView = (
    await fixture.call('GET', `/api/runs/${second[0]!.runId}`)
  ).json();
  assert.equal(secondView.result.knowledgeProvided, true);
  assert.equal(secondView.references.length, 0);
  assert.equal(secondView.knowledge.state, 'verified');
  await fixture.sources.withdraw(uncited.sourceId, 1, '虚构测试撤下');
  const invalid = (await fixture.call('GET', `/api/runs/${runId}`)).json();
  assert.equal(invalid.result, null);
  assert.equal(invalid.knowledge.state, 'invalidated');
  assert.deepEqual(invalid.activity, []);
  assert.equal(
    (await fixture.call('GET', `/api/runs/${second[0]!.runId}`)).json().result,
    null,
  );
});

test('重启恢复关闭本项目未来截止的活动过程，不回填或重执行', async (t) => {
  const fixture = await createContextApp(t);
  const owner = await fixture.actor();
  const id = await fixture.conversation(owner);
  const result = await fixture.run(owner, id);
  const repository = runRepository(fixture.db, fixture.config);
  const origin = (
    await fixture.pool.query('SELECT origin_session_id FROM runs WHERE id=$1', [
      result.events[0]!.runId,
    ])
  ).rows[0];
  const { row } = await repository.create(
    owner.id,
    origin.origin_session_id,
    id,
    fixture.payload('模拟中断'),
  );
  const runId = row.id;
  await repository.activity(owner.id, runId, {
    stepId: (await import('node:crypto')).randomUUID(),
    order: 1,
    kind: 'get_weather',
    title: '查询天气预报',
    status: 'running',
    startedAt: new Date().toISOString(),
    endedAt: null,
    durationMs: null,
    summary: '',
  });
  const before = fixture.counts.answers;
  await repository.recover();
  const view = await repository.get(owner.id, runId);
  assert.equal(view.reason, 'INTERRUPTED');
  assert.ok(view.activity?.every((item) => item.status !== 'running'));
  assert.equal(fixture.counts.answers, before);
});

test('过程写入32条边界、非法转换和持久化失败不得发布成功', async (t) => {
  const { createRunner } = await import('../src/runs/runner.js');
  const fixture = await createContextApp(t);
  const owner = await fixture.actor();
  const id = await fixture.conversation(owner);
  const completed = await fixture.run(owner, id);
  const session = (
    await fixture.pool.query('SELECT origin_session_id FROM runs WHERE id=$1', [
      completed.events[0]!.runId,
    ])
  ).rows[0].origin_session_id;
  const repository = runRepository(fixture.db, fixture.config);
  const { row } = await repository.create(
    owner.id,
    session,
    id,
    fixture.payload('测试边界'),
  );

  const activity = (order: number) => ({
    stepId: randomUUID(),
    order,
    kind: 'generating' as const,
    title: '组织回答',
    status: 'running' as const,
    startedAt: new Date().toISOString(),
    endedAt: null,
    durationMs: null,
    summary: '',
  });

  for (let order = 1; order <= 32; order++)
    await repository.activity(owner.id, row.id, activity(order));
  await assert.rejects(repository.activity(owner.id, row.id, activity(33)));
  const snapshot = await repository.get(owner.id, row.id);
  assert.equal(snapshot.activity?.length, 32);
  await assert.rejects(
    repository.activity(owner.id, row.id, snapshot.activity![0]!),
  );
  await repository.stop(owner.id, row.id);
  const next = await repository.create(
    owner.id,
    session,
    id,
    fixture.payload('测试写入故障'),
  );
  let calls = 0;
  const runner = createRunner(
    {
      ...repository,
      async activity() {
        throw new Error('受控写入失败');
      },
    },
    {
      async *generate() {
        calls++;
        yield { delta: '不应生成' };
      },
    },
  );
  let body = '';
  for await (const frame of runner.stream(next.row)) body += frame;
  const events = readFrames(body);
  assert.equal(calls, 0);
  assert.ok(!events.some((event) => event.type === 'answer.final'));
  assert.ok(
    !events.some(
      (event) =>
        event.type === 'run.activity' && event.activity.status === 'succeeded',
    ),
  );
  assert.equal((await repository.get(owner.id, next.row.id)).status, 'failed');
});
