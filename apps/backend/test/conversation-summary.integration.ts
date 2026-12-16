import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import type { StreamEvent } from '@parenting/contracts';
import { createContextApp } from './helpers/context-app.js';
import { runRepository } from '../src/runs/repository.js';

function ended(events: StreamEvent[]) {
  const value = events.at(-1);
  assert.ok(value?.type === 'run.ended');
  return value;
}

test('T07 隔离 PostgreSQL / HTTP / SSE：摘要与回答、预算、分支及迟到（外部传输为替身）', async (t) => {
  const env = await createContextApp(t);
  const who = await env.actor();
  const other = await env.actor();

  const stored = async (id: string) =>
    (
      await env.pool.query(
        'SELECT * FROM conversation_summaries WHERE conversation_id=$1',
        [id],
      )
    ).rows;

  const seeded = async (large = false) => {
    const id = await env.conversation(who);
    const rows = await env.seed(who, id, undefined, large);
    return { id, rows };
  };

  await t.test('空库迁移不生成摘要，短对话无额外请求', async () => {
    assert.equal(
      (await env.pool.query('SELECT count(*) FROM conversation_summaries'))
        .rows[0].count,
      '0',
    );
    const id = await env.conversation(who);
    const { events } = await env.run(who, id);
    assert.equal(ended(events).status, 'completed');
    assert.equal(env.counts.summaries, 0);
    assert.equal(env.counts.answers, 1);
    assert.equal(
      events.some(
        (event) =>
          event.type === 'run.progress' && event.phase === 'summarizing',
      ),
      false,
    );
    assert.equal((await stored(id)).length, 0);
  });

  await t.test(
    '首次退出窗口时选择原文，费用累计，历史 / 幂等不重发',
    async () => {
      const { id, rows } = await seeded();
      const before = { ...env.counts };
      const { events, input } = await env.run(who, id);
      assert.equal(ended(events).status, 'completed');
      assert.equal(env.counts.summaries - before.summaries, 1);
      assert.equal(env.counts.answers - before.answers, 1);
      assert.equal(
        events.filter(
          (event) =>
            event.type === 'run.progress' && event.phase === 'summarizing',
        ).length,
        1,
      );
      const [summary] = await stored(id);
      assert.equal(summary.items[0].sourceRunId, rows[0]!.id);
      assert.equal(summary.items[0].text, rows[0]!.inputText);
      assert.equal(summary.covered_through_id, rows[0]!.id);
      const summaryBody = JSON.stringify(env.bodies.at(-2));
      assert.ok(summaryBody.includes(rows[0]!.inputText));
      assert.ok(!summaryBody.includes(rows[0]!.id));
      assert.ok(!summaryBody.includes('旧回答'));
      assert.ok(!summaryBody.includes('旧思考摘要'));
      assert.ok(JSON.stringify(env.bodies.at(-1)).includes(rows[0]!.inputText));
      const [run] = (
        await env.pool.query(
          'SELECT id,input_tokens,output_tokens FROM runs WHERE operation_id=$1',
          [input.operationId],
        )
      ).rows;
      assert.equal(run.input_tokens, 30);
      assert.equal(run.output_tokens, 15);
      const calls = { ...env.counts };
      const replay = await env.call(
        who,
        'POST',
        `/api/conversations/${id}/runs`,
        input,
      );
      assert.equal(replay.json().status, 'completed');
      assert.equal(
        (await env.call(who, 'GET', `/api/runs/${run.id}`)).statusCode,
        200,
      );
      assert.equal(
        (await env.call(other, 'GET', `/api/runs/${run.id}`)).statusCode,
        404,
      );
      assert.equal(
        (
          await env.call(
            who,
            'GET',
            `/api/conversations/${id}/messages?limit=20&offset=0`,
          )
        ).statusCode,
        200,
      );
      assert.deepEqual(env.counts, calls);
      assert.ok(!JSON.stringify(replay.json()).includes('sourceRunId'));
      const next = await env.run(who, id);
      assert.equal(ended(next.events).status, 'completed');
      assert.equal((await stored(id))[0].covered_through_id, rows[1]!.id);
    },
  );

  await t.test('窗口扩展后无需更新；新 repository 从持久摘要恢复', async () => {
    const { id, rows } = await seeded(true);
    assert.equal(ended((await env.run(who, id)).events).status, 'completed');
    assert.equal((await stored(id))[0].covered_through_id, rows.at(-1)!.id);
    const before = { ...env.counts };
    const repository = runRepository(env.db, env.config);
    const login = (
      await env.pool.query('SELECT id FROM session WHERE user_id=$1 LIMIT 1', [
        who.id,
      ])
    ).rows[0];
    const { row } = await repository.create(
      who.id,
      login.id,
      id,
      env.payload(),
    );
    const context = await repository.summaryContext(who.id, row.id);
    assert.equal(context.state?.write, false);
    assert.equal(context.state?.items[0]?.text, rows[0]!.inputText);
    await repository.stop(who.id, row.id);
    const { events } = await env.run(who, id);
    assert.equal(ended(events).status, 'completed');
    assert.equal(env.counts.summaries, before.summaries);
    assert.equal(env.counts.answers, before.answers + 1);
  });

  await t.test('开关关闭、模式隔离及危机优先均不整理', async () => {
    const { id } = await seeded();
    const before = env.counts.summaries;
    env.config.contextSummaryEnabled = false;
    assert.equal(ended((await env.run(who, id)).events).status, 'completed');
    env.config.contextSummaryEnabled = true;
    const mixed = await seeded();
    await env.pool.query('UPDATE runs SET mode=$2 WHERE conversation_id=$1', [
      mixed.id,
      'fixture',
    ]);
    assert.equal(
      ended((await env.run(who, mixed.id)).events).status,
      'completed',
    );
    const urgent = await seeded();
    const result = await env.run(
      who,
      urgent.id,
      env.payload('我担心自己可能会伤害孩子'),
    );
    assert.equal(
      result.response.headers['x-parenting-safety-notice'],
      'urgent-support',
    );
    assert.equal(ended(result.events).status, 'completed');
    assert.equal(env.counts.summaries, before);
  });

  await t.test('积压完整输入超量时零外发，不截断或补后台调用', async () => {
    const id = await env.conversation(who);
    await env.seed(
      who,
      id,
      Array.from(
        { length: 15 },
        (_, i) => `第${i}条` + '材料限制。'.repeat(170),
      ),
    );
    const before = { ...env.counts };
    const { events } = await env.run(who, id);
    assert.equal(ended(events).reason, 'CONTEXT_NEEDS_INPUT');
    assert.equal(ended(events).status, 'rejected');
    assert.deepEqual(env.counts, before);
    assert.equal((await stored(id)).length, 0);
  });

  await t.test(
    '其他对象、账号、失败及未来轮次不进入摘要或近期消息',
    async () => {
      const id = await env.conversation(who);
      const rows = await env.seed(who, id, [
        '本对象只有十分钟，没有额外材料。',
        '失败轮次不能进入摘要',
        '未来轮次不能进入摘要',
        ...Array.from({ length: 7 }, (_, i) => `当前对象轮流问题${i}`),
      ]);
      await env.pool.query(
        "UPDATE runs SET status='failed',result=null WHERE id=$1",
        [rows[1]!.id],
      );
      await env.pool.query(
        "UPDATE runs SET created_at=now()+interval '1 hour' WHERE id=$1",
        [rows[2]!.id],
      );
      const otherObject = await env.conversation(who, 18);
      await env.seed(who, otherObject, ['另一孩子的专属背景不得混入']);
      const otherAccount = await env.conversation(other);
      await env.seed(other, otherAccount, ['另一账号的专属背景不得混入']);
      const before = env.bodies.length;
      assert.equal(ended((await env.run(who, id)).events).status, 'completed');
      const outbound = JSON.stringify(env.bodies.slice(before));
      for (const forbidden of [
        '另一孩子的专属背景',
        '另一账号的专属背景',
        '失败轮次不能进入摘要',
        '未来轮次不能进入摘要',
        '不得外发的供应商旧思考摘要',
      ])
        assert.ok(!outbound.includes(forbidden), forbidden);
      assert.ok(outbound.includes(rows[0]!.inputText));
    },
  );

  for (const [behavior, reason] of [
    ['summary-503', 'CONTEXT_SUMMARY_UNAVAILABLE'],
    ['summary-429', 'UPSTREAM_LIMITED'],
    ['invalid-summary', 'CONTEXT_SUMMARY_UNAVAILABLE'],
  ] as const) {
    await t.test(`${behavior} 只尝试一次，无回答或成功摘要`, async () => {
      const { id } = await seeded();
      const before = { ...env.counts };
      env.behavior(behavior);
      const { events } = await env.run(who, id);
      env.behavior('normal');
      assert.equal(ended(events).reason, reason);
      assert.equal(env.counts.summaries, before.summaries + 1);
      assert.equal(env.counts.answers, before.answers);
      assert.equal(
        events.some((event) => event.type === 'answer.final'),
        false,
      );
      assert.equal((await stored(id)).length, 0);
    });
  }

  await t.test('摘要成功后回答校验失败，摘要与答案一起不提交', async () => {
    const { id } = await seeded();
    env.behavior('invalid-answer');
    const { events } = await env.run(who, id);
    env.behavior('normal');
    assert.equal(ended(events).reason, 'CHECK_FAILED');
    assert.equal((await stored(id)).length, 0);
    assert.equal(
      events.some((event) => event.type === 'answer.final'),
      false,
    );
  });

  await t.test('摘要加回答三次失败共四次，未知消耗不记零', async () => {
    const { id } = await seeded();
    const before = { ...env.counts };
    env.behavior('answer-503');
    const { events, input } = await env.run(who, id);
    env.behavior('normal');
    assert.equal(ended(events).reason, 'UPSTREAM_BUSY');
    assert.equal(env.counts.summaries, before.summaries + 1);
    assert.equal(env.counts.answers, before.answers + 3);
    const [row] = (
      await env.pool.query(
        'SELECT input_tokens,output_tokens FROM runs WHERE operation_id=$1',
        [input.operationId],
      )
    ).rows;
    assert.equal(row.input_tokens, null);
    assert.equal(row.output_tokens, null);
    assert.equal((await stored(id)).length, 0);
  });

  await t.test('摘要后额度不足停止，不发回答、不返还已用预留', async () => {
    const { id } = await seeded();
    const prior = (
      await env.pool.query(
        "SELECT coalesce(sum(reserved),0) AS reserved FROM model_quota_buckets WHERE dimension='rpd'",
      )
    ).rows[0];
    const limit = env.config.rpd;
    env.config.rpd = Number(prior.reserved) + 1;
    const before = { ...env.counts };
    const { events } = await env.run(who, id);
    env.config.rpd = limit;
    assert.equal(ended(events).reason, 'UPSTREAM_LIMITED');
    assert.equal(env.counts.summaries, before.summaries + 1);
    assert.equal(env.counts.answers, before.answers);
    assert.equal((await stored(id)).length, 0);
  });

  await t.test(
    '摘要及回答等待中停止，忽略 abort 的迟到结果不能提交',
    async () => {
      for (const stage of ['summary', 'answer'] as const) {
        const { id } = await seeded();
        const input = env.payload();
        const started = env.hold(stage);
        const pending = env.run(who, id, input);
        await started;
        const [run] = (
          await env.pool.query('SELECT id FROM runs WHERE operation_id=$1', [
            input.operationId,
          ])
        ).rows;
        assert.equal(
          (await env.call(who, 'POST', `/api/runs/${run.id}/cancel`, {})).json()
            .status,
          'cancelled',
        );
        assert.equal(ended((await pending).events).reason, 'USER_CANCELLED');
        env.release();
        env.behavior('normal');
        await delay(30);
        assert.equal((await stored(id)).length, 0);
        assert.equal(
          (await env.call(who, 'GET', `/api/runs/${run.id}`)).json().status,
          'cancelled',
        );
      }
    },
  );

  await t.test(
    '真实 HTTP 断线中止摘要，旧背景在整理中失效也不能提交',
    async () => {
      const { id } = await seeded();
      const address = await env.app.listen({ host: '127.0.0.1', port: 0 });
      const input = env.payload();
      const started = env.hold('summary');
      const controller = new AbortController();
      const response = await fetch(`${address}/api/conversations/${id}/runs`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          cookie: who.cookie,
          origin: 'http://127.0.0.1:5173',
          'x-csrf-protection': '1',
          'content-type': 'application/json',
        },
        body: JSON.stringify(input),
      });
      assert.equal(response.status, 200);
      await started;
      controller.abort();
      await response.body?.cancel().catch(() => {});
      await delay(100);
      env.release();
      env.behavior('normal');
      assert.equal(
        (
          await env.pool.query(
            'SELECT reason FROM runs WHERE operation_id=$1',
            [input.operationId],
          )
        ).rows[0].reason,
        'DISCONNECTED',
      );
      assert.equal((await stored(id)).length, 0);
      const next = await seeded();
      const waiting = env.hold('summary');
      const pending = env.run(who, next.id);
      await waiting;
      await env.pool.query(
        'INSERT INTO run_knowledge (run_id,snapshot) VALUES ($1,$2)',
        [next.rows[0]!.id, {}],
      );
      await env.call(
        who,
        'GET',
        `/api/conversations/${next.id}/messages?limit=20&offset=0`,
      );
      assert.equal(ended((await pending).events).reason, 'CONTEXT_CHANGED');
      env.release();
      env.behavior('normal');
      assert.equal((await stored(next.id)).length, 0);
    },
  );

  await t.test('run 总截止先于摘要返回；超时后不调用回答', async () => {
    const { id } = await seeded();
    const before = env.counts.answers;
    const timeout = env.config.timeoutMs;
    env.config.timeoutMs = 1000;
    const started = env.hold('summary');
    const pending = env.run(who, id);
    await started;
    assert.equal(ended((await pending).events).reason, 'TIMEOUT');
    env.release();
    env.behavior('normal');
    env.config.timeoutMs = timeout;
    await delay(30);
    assert.equal(env.counts.answers, before);
    assert.equal((await stored(id)).length, 0);
  });

  await t.test('编辑准入失败保留摘要，成功编辑原子清除并推进修订', async () => {
    const { id, rows } = await seeded();
    await env.run(who, id);
    const head = (
      await env.call(who, 'GET', `/api/conversations/${id}/runs/latest`)
    ).json();
    const edit = {
      ...env.payload('我已重新安排，现在有半小时。'),
      replacesRunId: rows[0]!.id,
      expectedHeadId: randomUUID(),
    };
    assert.equal(
      (await env.call(who, 'POST', `/api/conversations/${id}/runs`, edit))
        .statusCode,
      409,
    );
    assert.equal((await stored(id)).length, 1);
    const { events } = await env.run(who, id, {
      ...edit,
      operationId: randomUUID(),
      expectedHeadId: head.id,
    });
    assert.equal(ended(events).status, 'completed');
    assert.equal((await stored(id)).length, 0);
    const [conversation] = (
      await env.pool.query(
        'SELECT version,summary_revision FROM conversations WHERE id=$1',
        [id],
      )
    ).rows;
    assert.equal(conversation.version, 1);
    assert.equal(conversation.summary_revision, 2);
  });

  await t.test('现有来源失效重置事务清理摘要，旧起点不回流', async () => {
    const { id, rows } = await seeded();
    await env.run(who, id);
    await env.pool.query(
      'INSERT INTO run_knowledge (run_id,snapshot) VALUES ($1,$2)',
      [rows[0]!.id, {}],
    );
    const next = await env.call(
      who,
      'POST',
      `/api/conversations/${id}/runs`,
      env.payload(),
    );
    assert.equal(next.statusCode, 409);
    assert.equal((await stored(id)).length, 0);
    const [conversation] = (
      await env.pool.query(
        'SELECT version,summary_revision FROM conversations WHERE id=$1',
        [id],
      )
    ).rows;
    assert.equal(conversation.version, 2);
    assert.equal(conversation.summary_revision, 2);
    const after = await env.run(who, id, {
      ...env.payload(),
      expectedVersion: 2,
    });
    assert.equal(ended(after.events).status, 'completed');
    assert.ok(!JSON.stringify(env.bodies.at(-1)).includes(rows[0]!.inputText));
  });

  await t.test('摘要等待中登出，迟到内容无效，既有成功摘要仍保留', async () => {
    const actor = await env.actor();
    const id = await env.conversation(actor);
    await env.seed(actor, id);
    await env.run(actor, id);
    const before = JSON.stringify(await stored(id));
    const started = env.hold('summary');
    const pending = env.run(actor, id);
    await started;
    assert.equal(
      (await env.call(actor, 'POST', '/api/auth/sign-out', {})).statusCode,
      200,
    );
    env.release();
    env.behavior('normal');
    assert.equal(ended((await pending).events).reason, 'SESSION_ENDED');
    assert.equal(JSON.stringify(await stored(id)), before);
  });

  await t.test('服务关闭中断摘要并持久化终态，迟到结果无效', async () => {
    const { id } = await seeded();
    const started = env.hold('summary');
    const pending = env.run(who, id);
    await started;
    await env.app.close();
    assert.equal(ended((await pending).events).reason, 'SERVER_SHUTDOWN');
    env.release();
    env.behavior('normal');
    assert.equal((await stored(id)).length, 0);
  });
});
