import { createExcerptApp, readFrames } from './helpers/excerpt-app.js';
import { todayInShanghai } from '@parenting/contracts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { StreamEvent } from '@parenting/contracts';
import {
  createKnowledgeDatabase,
  testVector,
} from './helpers/knowledge-database.js';
import { conversations, session, user } from '../src/db/schema.js';
import { readModelConfig } from '../src/models/config.js';
import { createModels } from '../src/models/models.js';
import { runRepository } from '../src/runs/repository.js';
import { createRunner } from '../src/runs/runner.js';
import { withKnowledge } from '../src/runs/knowledge.js';
import { createKnowledgeServices } from '../src/knowledge/services.js';
import { UpstreamError } from '../src/models/upstream.js';

test('上游有界重试：真实数据库计额、运行终态与来源隔离（传输为受控替身）', async (t) => {
  const { db, pool } = await createKnowledgeDatabase(t);
  const logs: string[] = [];
  t.mock.method(console, 'warn', (value: string) => {
    logs.push(value);
  });
  t.beforeEach(async () => {
    logs.length = 0;
    // 避免清表的排他锁与上一轮仍在结束的状态检查互相等待。
    await pool.query('DELETE FROM "user"');
    await pool.query('DELETE FROM model_quota_buckets');
    await pool.query('DELETE FROM kb_sources');
  });
  const modelConfig = {
    ...readModelConfig({ MODEL_MODE: 'fixture' }),
    mode: 'google' as const,
    project: 'retry-test',
    model: 'gemini-3.1-flash-lite',
    apiKey: 'synthetic',
  };

  async function setup(rpm = 10, knownAge = false) {
    const ownerId = randomUUID(),
      sessionId = randomUUID(),
      conversationId = randomUUID();
    await db.insert(user).values({
      id: ownerId,
      name: '虚构测试',
      email: `${ownerId}@example.invalid`,
    });
    await db.insert(session).values({
      id: sessionId,
      token: randomUUID(),
      userId: ownerId,
      expiresAt: new Date(Date.now() + 60000),
    });
    await db.insert(conversations).values({
      id: conversationId,
      ownerId,
      subjectName: '临时对象',
      age: knownAge
        ? { kind: 'manual', months: 30, observedOn: todayInShanghai() }
        : null,
      question: '虚构重试问题',
      operationId: randomUUID(),
      requestHash: 'synthetic',
    });
    const config = { ...modelConfig, rpm };
    const repository = runRepository(db, config);
    const input = {
      operationId: randomUUID(),
      expectedVersion: 1,
      message: '虚构重试问题',
    };
    const { row } = await repository.create(
      ownerId,
      sessionId,
      conversationId,
      input,
    );
    return {
      ownerId,
      sessionId,
      conversationId,
      repository,
      config,
      input,
      row,
    };
  }

  async function reservations(project = modelConfig.project) {
    return (
      await pool.query(
        'SELECT dimension, sum(reserved)::int AS n FROM model_quota_buckets WHERE project=$1 GROUP BY dimension ORDER BY dimension',
        [project],
      )
    ).rows;
  }

  function response(text = '虚构完成。') {
    return new Response(
      `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text }] }, index: 0, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } })}\n\n`,
      { headers: { 'content-type': 'text/event-stream' } },
    );
  }

  async function collect(
    runner: ReturnType<typeof createRunner>,
    row: Awaited<ReturnType<typeof setup>>['row'],
  ) {
    const events: StreamEvent[] = [];
    try {
      for await (const item of runner.stream(row))
        events.push(JSON.parse(item.split('\ndata: ')[1]!));
      return events;
    } finally {
      await runner.close();
    }
  }

  await t.test(
    '生成503后恢复只建一个run，RPM/RPD/TPM均追加，幂等不再计额',
    async () => {
      const s = await setup();
      let calls = 0;
      const runner = createRunner(
        s.repository,
        createModels(s.config, async () =>
          ++calls === 1 ? new Response(null, { status: 503 }) : response(),
        ),
      );
      const events = await collect(runner, s.row);
      assert.equal(calls, 2);
      assert.equal(
        events.filter((event) => event.type === 'answer.final').length,
        1,
      );
      assert.equal(
        (await s.repository.get(s.ownerId, s.row.id)).status,
        'completed',
      );
      const quota = await reservations();
      assert.deepEqual(quota, [
        { dimension: 'rpd', n: 2 },
        { dimension: 'rpm', n: 2 },
        {
          dimension: 'tpm',
          n: 2 * (s.config.inputTokenReserve + s.config.maxOutputTokens),
        },
      ]);
      const duplicate = await s.repository.create(
        s.ownerId,
        s.sessionId,
        s.conversationId,
        s.input,
      );
      assert.equal(duplicate.created, false);
      assert.equal(duplicate.row.id, s.row.id);
      assert.deepEqual(await reservations(), quota);
      assert.equal(
        (await pool.query('SELECT count(*)::int AS n FROM runs')).rows[0].n,
        1,
      );
      await assert.rejects(
        s.repository.reserveRetry(randomUUID(), s.row.id),
        (error: unknown) =>
          !!error &&
          typeof error === 'object' &&
          'statusCode' in error &&
          error.statusCode === 404,
      );
    },
  );

  function interrupted(
    code: number | null = 500,
    status = 'INTERNAL',
    text = '虚构的暂时回答。',
  ) {
    const data = JSON.stringify({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text }],
          },
          index: 0,
        },
      ],
    });
    return new Response(
      'data: ' +
        data +
        '\n\ndata: ' +
        JSON.stringify({
          error: {
            code,
            message: 'private failure',
            status,
          },
        }) +
        '\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    );
  }

  await t.test('知识流中断后复用检索，撤回旧引用且仅保存终稿', async (t) => {
    let calls = 0;
    const fixture = await createExcerptApp(
      t,
      modelConfig,
      createModels(modelConfig, async () =>
        ++calls === 1
          ? interrupted(502, 'BAD_GATEWAY', '暂时回答。[cite:K1]\n\n下一段。')
          : response('根据资料可以轮流。[cite:K1]'),
      ),
    );
    await fixture.seed('stream-recovery');
    const conversation = await fixture.conversation();
    const result = await fixture.call(
      'POST',
      `/api/conversations/${conversation}/runs`,
      fixture.request(),
    );
    const events = readFrames(result.body);
    assert.equal(calls, 2);
    assert.equal(fixture.counts.embeddings, 1);
    assert.deepEqual(
      events
        .filter((e) =>
          ['answer.citation', 'answer.retract', 'answer.final'].includes(
            e.type,
          ),
        )
        .map((e) => e.type),
      ['answer.citation', 'answer.retract', 'answer.citation', 'answer.final'],
    );
    const saved = await fixture.call('GET', `/api/runs/${events[0]!.runId}`);
    assert.equal(saved.json().result.text, '根据资料可以轮流。[1]');
    assert.equal(saved.json().result.citations.length, 1);
  });

  for (const [scenario, expectedCalls, expectedStatus] of [
    ['恢复', 2, 'completed'],
    ['网关协议错误', 2, 'completed'],
    ['未知错误', 1, 'failed'],
    ['再次中断', 2, 'failed'],
    ['恢复时503', 2, 'failed'],
    ['额度不足', 1, 'limited'],
    ['流内429', 1, 'failed'],
    ['流内403', 1, 'failed'],
  ] as const) {
    await t.test('首次200流中断后' + scenario, async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const s = await setup(scenario === '额度不足' ? 1 : 10);
      let calls = 0;
      const runner = createRunner(
        s.repository,
        createModels(s.config, async () => {
          calls++;
          if (scenario === '网关协议错误' && calls === 1)
            return interrupted(null, 'upstream_protocol_error');
          if (scenario === '未知错误')
            return interrupted(null, 'UNKNOWN_ERROR');
          if (scenario === '流内429')
            return interrupted(429, 'RESOURCE_EXHAUSTED');
          if (scenario === '流内403')
            return interrupted(403, 'PERMISSION_DENIED');
          if (calls === 1 || scenario === '再次中断') return interrupted();
          if (scenario === '恢复时503')
            return new Response(null, { status: 503 });
          return response();
        }),
      );
      const events = await collect(runner, s.row);
      assert.equal(calls, expectedCalls);
      assert.equal((await reservations())[0].n, expectedCalls);
      const saved = await s.repository.get(s.ownerId, s.row.id);
      assert.equal(saved.status, expectedStatus);
      const retract = events.findIndex((e) => e.type === 'answer.retract');
      const firstDelta = events.findIndex((e) => e.type === 'answer.delta');
      assert.ok(firstDelta >= 0 && retract > firstDelta);
      const finals = events.filter((e) => e.type === 'answer.final');
      if (expectedStatus === 'completed') {
        assert.equal(finals.length, 1);
        assert.deepEqual(
          events
            .slice(retract + 1)
            .filter((e) => e.type === 'answer.delta')
            .map((e) => e.delta)
            .join(''),
          '虚构完成。',
        );
        assert.match(JSON.stringify(saved.result), /虚构完成/u);
        assert.doesNotMatch(JSON.stringify(saved.result), /暂时回答/u);
      } else {
        assert.equal(finals.length, 0);
        assert.equal(saved.result, null);
      }
      assert.doesNotMatch(logs.join(''), /private failure|暂时回答/u);
    });
  }

  await t.test('流错误撤回时取消，禁止继续出站', async () => {
    const s = await setup();
    let calls = 0;
    const runner = createRunner(
      s.repository,
      createModels(s.config, async () => {
        calls++;
        return interrupted();
      }),
    );
    let cancelled = false;
    try {
      for await (const item of runner.stream(s.row)) {
        const event = JSON.parse(item.split('\ndata: ')[1]!) as StreamEvent;
        if (event.type === 'answer.retract' && !cancelled) {
          cancelled = true;
          await s.repository.stop(s.ownerId, s.row.id);
          runner.abort(s.row.id, 'USER_CANCELLED');
        }
      }
    } finally {
      await runner.close();
    }
    assert.ok(cancelled);
    assert.equal(calls, 1);
    assert.equal(
      (await s.repository.get(s.ownerId, s.row.id)).status,
      'cancelled',
    );
  });

  await t.test(
    '生成502重试后200流中断，撤回且不保存草稿或第三次出站',
    async () => {
      const s = await setup();
      let calls = 0;
      const runner = createRunner(
        s.repository,
        createModels(s.config, async () => {
          if (++calls === 1) return new Response(null, { status: 502 });
          return interrupted();
        }),
      );
      const events = await collect(runner, s.row);
      assert.equal(calls, 2);
      assert.ok(events.some((e) => e.type === 'answer.delta'));
      assert.equal(events.filter((e) => e.type === 'answer.retract').length, 1);
      assert.ok(!events.some((e) => e.type === 'answer.final'));
      const saved = await s.repository.get(s.ownerId, s.row.id);
      assert.equal(saved.status, 'failed');
      assert.equal(saved.result, null);
      assert.equal((await reservations())[0].n, 2);
      assert.deepEqual(
        logs
          .map((line) => JSON.parse(line))
          .filter((e) => e.event === 'upstream.failure')
          .map((e) => [e.stage, e.attempt, e.statusCode, e.retry]),
        [
          ['generation', 1, 502, true],
          ['generation', 2, 200, false],
        ],
      );
      assert.doesNotMatch(logs.join(''), /private failure|虚构的暂时回答/u);
    },
  );

  await t.test(
    '重试额度不足以limited结束，仅一次出站且保留首次预留',
    async (quotaTest) => {
      quotaTest.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const s = await setup(1);
      let calls = 0;
      const runner = createRunner(
        s.repository,
        createModels(s.config, async () => {
          calls++;
          return new Response(null, { status: 503 });
        }),
      );
      const events = await collect(runner, s.row);
      assert.equal(calls, 1);
      const last = events.at(-1);
      assert.deepEqual(
        last?.type === 'run.ended' ? [last.status, last.reason] : [],
        ['limited', 'UPSTREAM_LIMITED'],
      );
      assert.equal((await reservations())[0].n, 1);
    },
  );

  for (const reason of [
    'USER_CANCELLED',
    'SESSION_ENDED',
    'CONTEXT_CHANGED',
  ] as const) {
    await t.test(`退避期间${reason}不再出站或成功落库`, async () => {
      const s = await setup();
      let calls = 0;
      let started!: () => void;
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      const runner = createRunner(
        s.repository,
        createModels(s.config, async () => {
          calls++;
          started();
          return new Response(null, { status: 503 });
        }),
      );
      const pending = collect(runner, s.row);
      await ready;
      if (reason === 'USER_CANCELLED') {
        await s.repository.stop(s.ownerId, s.row.id);
        runner.abort(s.row.id, reason);
      } else if (reason === 'SESSION_ENDED') {
        await pool.query(
          "UPDATE session SET expires_at=now()-interval '1 second' WHERE id=$1",
          [s.sessionId],
        );
      } else {
        await pool.query(
          'UPDATE conversations SET version=version+1 WHERE id=$1',
          [s.conversationId],
        );
      }
      const events = await pending;
      const last = events.at(-1);
      assert.ok(last?.type === 'run.ended');
      assert.equal(last.reason, reason);
      assert.equal(calls, 1);
      assert.ok(!events.some((event) => event.type === 'answer.final'));
      assert.equal((await reservations())[0].n, 1);
    });
  }

  const knowledgeConfig = {
    rerankEnabled: true as const,
    embedding: {
      protocol: 'google' as const,
      baseURL: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'synthetic',
      model: 'gemini-embedding-001',
      dimensions: 768,
      project: 'google',
    },

    rerank: {
      protocol: 'siliconflow' as const,
      baseURL: 'https://api.siliconflow.cn/v1',
      apiKey: 'synthetic',
      model: 'BAAI/bge-reranker-v2-m3',
    },
    rerankProject: 'siliconflow',
    embeddingRpm: 20,
    embeddingTpm: 100000,
    embeddingRpd: 100,
    rerankRpm: 20,
    rerankTpm: 100000,
    rerankRpd: 100,
    maxConcurrent: 1,
    minimumScore: 0,
  };

  for (const [stage, status] of [
    ['countTokens', 502],
    ['countTokens', 503],
    ['embedding', 502],
    ['rerank', 503],
  ] as const) {
    await t.test(
      `${stage}${status}恢复，逐HTTP预留且只重试失败阶段`,
      async () => {
        const calls: string[] = [];
        let failed = false;
        const services = createKnowledgeServices(
          db,
          knowledgeConfig,
          async (url) => {
            const current = String(url).endsWith(':countTokens')
              ? 'countTokens'
              : String(url).endsWith(':embedContent')
                ? 'embedding'
                : 'rerank';
            calls.push(current);
            if (current === stage && !failed) {
              failed = true;
              return new Response(null, { status });
            }
            return Response.json(
              current === 'countTokens'
                ? { totalTokens: 5 }
                : current === 'embedding'
                  ? { embedding: { values: testVector() } }
                  : { results: [{ index: 0, relevance_score: 1 }] },
            );
          },
        );
        if (stage === 'rerank')
          await services.rerank!(
            '虚构',
            ['虚构片段'],
            AbortSignal.timeout(6000),
          );
        else
          await services.embed(
            '虚构',
            'RETRIEVAL_QUERY',
            AbortSignal.timeout(6000),
          );
        assert.deepEqual(
          calls,
          stage === 'countTokens'
            ? ['countTokens', 'countTokens', 'embedding']
            : stage === 'embedding'
              ? ['countTokens', 'embedding', 'embedding']
              : ['rerank', 'rerank'],
        );
        const quota = await reservations(
          stage === 'rerank' ? 'rerank:siliconflow' : 'embedding:google',
        );
        assert.equal(quota[0].n, calls.length);
        assert.equal(quota[1].n, calls.length);
        const failure = logs
          .map((value) => JSON.parse(value))
          .find((value) => value.event === 'upstream.failure');
        assert.equal(failure.stage, stage);
        assert.equal(failure.statusCode, status);
        assert.equal(failure.attempt, 1);
        assert.equal(failure.retry, true);
      },
    );
  }

  await t.test(
    '向量重试后读取响应体失败，记录第二次尝试且保留两次预留',
    async (t) => {
      const requestLogs: string[] = [];
      t.mock.method(console, 'info', (value: string) => {
        requestLogs.push(value);
      });
      let calls = 0;
      let bytes = 0;
      const services = createKnowledgeServices(
        db,
        {
          ...knowledgeConfig,
          embedding: {
            ...knowledgeConfig.embedding,
            protocol: 'openai',
            baseURL: 'https://vector.example.invalid/v1',
          },
        },
        async (_input, init) => {
          calls++;
          const body = init?.body;
          assert.ok(typeof body === 'string');
          bytes += Buffer.byteLength(body);
          if (calls === 1)
            return new Response('private-upstream-response', { status: 503 });
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.error(
                  new Error('private-stream-error', {
                    cause: { code: 'UND_ERR_BODY_TIMEOUT' },
                  }),
                );
              },
            }),
          );
        },
      );
      await assert.rejects(
        services.embed(
          'private-query',
          'RETRIEVAL_QUERY',
          AbortSignal.timeout(6000),
        ),
        { stage: 'embedding', category: 'network' },
      );
      assert.equal(calls, 2);
      assert.deepEqual(await reservations('embedding:google'), [
        { dimension: 'rpd', n: 2 },
        { dimension: 'rpm', n: 2 },
        { dimension: 'tpm', n: bytes },
      ]);
      assert.deepEqual(
        requestLogs.map((line) => {
          const { event, attempt } = JSON.parse(line);
          return [event, attempt];
        }),
        [
          ['model.request', 1],
          ['model.request', 2],
          ['upstream.retry_response', 2],
        ],
      );
      assert.doesNotMatch(
        [...requestLogs, ...logs].join(''),
        /private-|https:/,
      );
      const failures = logs.map((line) => JSON.parse(line));
      const { elapsedMs, retryDelayMs, ...first } = failures[0];
      assert.ok(elapsedMs >= 0 && retryDelayMs >= 1000);
      assert.deepEqual(
        [first, ...failures.slice(1)],
        [
          {
            event: 'upstream.failure',
            stage: 'embedding',
            category: 'busy',
            attempt: 1,
            retry: true,
            responseKind: 'text',
            statusCode: 503,
          },
          {
            event: 'upstream.failure',
            stage: 'embedding',
            category: 'network',
            attempt: 2,
            retry: false,
            networkCode: 'UND_ERR_BODY_TIMEOUT',
          },
        ],
      );
    },
  );

  await t.test(
    '知识追加额度不足不重发，失败原因区分知识服务',
    async (quotaTest) => {
      quotaTest.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      let calls = 0;
      const services = createKnowledgeServices(
        db,
        { ...knowledgeConfig, embeddingRpm: 1 },
        async () => {
          calls++;
          return new Response(null, { status: 503 });
        },
      );
      await assert.rejects(
        services.embed('虚构', 'RETRIEVAL_QUERY', AbortSignal.timeout(5000)),
        (error) =>
          !!error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'KNOWLEDGE_RATE_LIMITED',
      );
      assert.equal(calls, 1);
      const s = await setup(10, true);
      const repository = withKnowledge(db, s.repository, {
        minimumScore: 0,
        embed: async () => {
          throw new UpstreamError('embedding', 'busy', 503);
        },
        rerank: null,
      });
      const context = await repository.context(s.ownerId, s.row.id);
      assert.ok(typeof context !== 'string');
      assert.equal(context.knowledgeStatus, 'unavailable');
      assert.equal(
        (await s.repository.get(s.ownerId, s.row.id)).status,
        'running',
      );
      await s.repository.stop(s.ownerId, s.row.id);
    },
  );
});
