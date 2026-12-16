import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { safetyNoticeHeader, type StreamEvent } from '@parenting/contracts';
import { createExcerptApp, readFrames } from './helpers/excerpt-app.js';
import { resetKnowledge, testVector } from './helpers/knowledge-database.js';
import { KnowledgeError } from '../src/knowledge/errors.js';
import { UpstreamError } from '../src/models/upstream.js';
import { withKnowledge } from '../src/runs/knowledge.js';
import { runRepository } from '../src/runs/repository.js';
import { createRunner } from '../src/runs/runner.js';
import { lockKnowledgeMutation } from '../src/knowledge/vector-cleanup.js';

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test(
  '摘录发布：安全提示、额度、在途取消与来源提交竞争（真实HTTP/隔离库）',
  { timeout: 90000 },
  async (t) => {
    const h = await createExcerptApp(t);
    const {
      app,
      pool,
      db,
      call,
      config,
      conversation,
      seed,
      request,
      knowledge,
      sources,
      counts,
    } = h;
    const defaults = { ...knowledge };
    const timeout = config.timeoutMs;
    const nativeFetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async () => {
      throw new Error('禁止外部HTTP');
    });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    t.beforeEach(async () => {
      await resetKnowledge(pool);
      Object.assign(knowledge, defaults);
      config.timeoutMs = timeout;
      config.maxConcurrent = 10;
    });

    const post = (id: string, body = request()) =>
      nativeFetch(`${address}/api/conversations/${id}/runs`, {
        method: 'POST',
        headers: { ...h.headers, cookie: h.owner.cookie },
        body: JSON.stringify(body),
      });

    const read = async (response: Response) =>
      readFrames(await response.text());

    const assertStopped = (events: StreamEvent[], reason?: string) => {
      const last = events.at(-1);
      assert.ok(last?.type === 'run.ended');
      assert.notEqual(last.status, 'completed');
      if (reason) assert.equal(last.reason, reason);
      assert.equal(
        events.some((event) =>
          /answer.delta|answer.block|reasoning.delta|answer.final/.test(
            event.type,
          ),
        ),
        false,
      );
    };

    await t.test(
      '安全响应头与即时支持不等待知识检索，危机路径跳过检索',
      async () => {
        await seed('safety-risk');
        let calls = 0;
        knowledge.embed = async () => {
          calls++;
          throw new Error('危机不应检索');
        };
        for (const message of [
          '孩子无法呼吸',
          '（虚构测试）我现在很生气，担心自己会伤害孩子，想先获得帮助。',
        ]) {
          const id = await conversation();
          const response = await post(id, request(message));
          const events = await read(response);
          assert.equal(response.status, 200);
          assert.equal(
            response.headers.get(safetyNoticeHeader),
            'urgent-support',
          );
          assert.equal(events.at(-1)?.type, 'run.ended');
        }
        assert.equal(calls, 0);
        const missing = await call(
          'POST',
          '/api/conversations/00000000-0000-0000-0000-000000000000/runs',
          request('孩子无法呼吸'),
        );
        assert.equal(missing.statusCode, 404);
        assert.equal(
          missing.headers[safetyNoticeHeader.toLowerCase()],
          undefined,
        );
      },
    );

    await t.test('第三人称安全讨论按普通问答检索资料', async () => {
      await seed('general-caregiver-support');
      const before = counts.embeddings;
      const response = await post(
        await conversation(),
        request('担心自己会伤害孩子的家长应该怎样向社区寻求帮助？'),
      );
      const ended = (await read(response)).at(-1);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get(safetyNoticeHeader), null);
      assert.equal(counts.embeddings, before + 1);
      assert.ok(ended?.type === 'run.ended');
      assert.equal(ended.status, 'completed');
    });

    await t.test(
      '运行并发限制仍存在，同操作无重复embedding且生成额度不预留',
      async () => {
        await seed('concurrency');
        const quotaBefore = (
          await pool.query(
            'SELECT count(*)::int n FROM model_quota_buckets WHERE project=$1',
            [config.project],
          )
        ).rows[0].n;
        const entered = gate(),
          release = gate();
        let calls = 0;
        knowledge.embed = async () => {
          calls++;
          entered.resolve();
          await release.promise;
          return testVector();
        };
        config.maxConcurrent = 1;
        const id = await conversation(),
          other = await conversation();
        const payload = request();
        const response = await post(id, payload);
        await entered.promise;
        const retry = await call(
          'POST',
          `/api/conversations/${id}/runs`,
          payload,
        );
        assert.equal(retry.statusCode, 200);
        assert.equal(calls, 1);
        assert.equal(
          (await call('POST', `/api/conversations/${other}/runs`, request()))
            .statusCode,
          429,
        );
        assert.equal(
          (await call('POST', `/api/conversations/${id}/runs`, request()))
            .statusCode,
          409,
        );
        assert.equal(
          (
            await pool.query(
              'SELECT count(*)::int AS n FROM model_quota_buckets WHERE project=$1',
              [config.project],
            )
          ).rows[0].n,
          quotaBefore,
        );
        await call('POST', `/api/runs/${retry.json().id}/cancel`, {});
        assertStopped(await read(response), 'USER_CANCELLED');
        release.resolve();
      },
    );

    for (const kind of [
      'cancel',
      'session',
      'version',
      'source',
      'timeout',
      'disconnect',
    ] as const) {
      await t.test(
        `检索挂起时${kind}，忽略abort的迟到返回不能完成`,
        async () => {
          const source = await seed(`late-${kind}`);
          const id = await conversation();
          if (kind === 'source')
            await call('POST', `/api/conversations/${id}/runs`, request());
          const entered = gate(),
            release = gate();
          knowledge.embed = async () => {
            entered.resolve();
            await release.promise;
            return testVector();
          };
          const controller = new AbortController();
          const response = await nativeFetch(
            `${address}/api/conversations/${id}/runs`,
            {
              method: 'POST',
              headers: { ...h.headers, cookie: h.owner.cookie },
              body: JSON.stringify(request()),
              signal: controller.signal,
            },
          );
          await entered.promise;
          const row = (
            await pool.query(
              'SELECT id,origin_session_id FROM runs WHERE conversation_id=$1 ORDER BY created_at DESC LIMIT 1',
              [id],
            )
          ).rows[0];
          // 从已进入检索的等待点触发持久截止，避免负载下在 entered 前过期。
          if (kind === 'timeout')
            await pool.query(
              "UPDATE runs SET deadline=now()+interval '400 milliseconds' WHERE id=$1",
              [row.id],
            );
          try {
            if (kind === 'cancel')
              await call('POST', `/api/runs/${row.id}/cancel`, {});
            if (kind === 'session')
              await pool.query(
                "UPDATE session SET expires_at=NOW()-interval '1 second' WHERE id=$1",
                [row.origin_session_id],
              );
            if (kind === 'version')
              await pool.query(
                'UPDATE conversations SET version=version+1 WHERE id=$1',
                [id],
              );
            if (kind === 'source') {
              await sources.withdraw(source.sourceId, 1, '挂起时撤下');
              release.resolve();
            }
            if (kind === 'disconnect') {
              controller.abort();
              await response.body?.cancel().catch(() => {});
              for (let i = 0; i < 100; i++) {
                const status = (
                  await pool.query('SELECT status FROM runs WHERE id=$1', [
                    row.id,
                  ])
                ).rows[0].status;
                if (!['running', 'streaming', 'validating'].includes(status))
                  break;
                await delay(10);
              }
            } else {
              const events = await read(response);
              assertStopped(
                events,
                kind === 'cancel'
                  ? 'USER_CANCELLED'
                  : kind === 'session'
                    ? 'SESSION_ENDED'
                    : kind === 'version'
                      ? 'CONTEXT_CHANGED'
                      : kind === 'timeout'
                        ? 'TIMEOUT'
                        : 'CONTEXT_CHANGED',
              );
            }
            release.resolve();
            await delay(25);
            const saved = (
              await pool.query('SELECT status,result FROM runs WHERE id=$1', [
                row.id,
              ])
            ).rows[0];
            assert.notEqual(saved.status, 'completed');
            assert.equal(saved.result, null);
            assert.equal(
              (
                await pool.query(
                  'SELECT count(*)::int AS n FROM run_knowledge WHERE run_id=$1 AND snapshot IS NOT NULL AND invalidated_at IS NULL',
                  [row.id],
                )
              ).rows[0].n,
              0,
            );
          } finally {
            release.resolve();
            controller.abort();
            if (kind === 'session')
              await pool.query(
                "UPDATE session SET expires_at=NOW()+interval '1 hour' WHERE id=$1",
                [row.origin_session_id],
              );
          }
        },
      );
    }

    for (const [label, failure, reason] of [
      [
        '503',
        new UpstreamError('embedding', 'busy', 503),
        'KNOWLEDGE_SERVICE_ERROR',
      ],
      [
        '429',
        new KnowledgeError('KNOWLEDGE_RATE_LIMITED', '限额'),
        'UPSTREAM_LIMITED',
      ],
      [
        '非法响应',
        new KnowledgeError('INVALID_RERANK', '无效'),
        'KNOWLEDGE_SERVICE_ERROR',
      ],
    ] as const) {
      await t.test(`${label}如实终止，不自动生成`, async () => {
        knowledge.embed = async () => {
          throw failure;
        };
        const result = await call(
          'POST',
          `/api/conversations/${await conversation()}/runs`,
          request(),
        );
        const events = readFrames(result.body);
        if (label === '503') {
          assert.equal(events.at(-1)?.type, 'run.ended');
          const final = events.find((event) => event.type === 'answer.final');
          assert.ok(
            final?.result.answerType === 'knowledge-chat' &&
              final.result.retrievalStatus === 'unavailable',
          );
        } else assertStopped(events, reason);
      });
    }

    await t.test('最终维护锁排队：来源撤下先提交，摘录不能落库', async () => {
      const source = await seed('commit-race');
      const id = await conversation();
      // 复用当前账号真实登录会话，在完成之前设置可观察的核对屏障。
      const login = (
        await pool.query(
          'SELECT id FROM session WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1',
          [h.owner.id],
        )
      ).rows[0];
      const base = runRepository(db, config, true);
      const repository = withKnowledge(db, base, knowledge);
      const { row } = await base.create(h.owner.id, login.id, id, request());
      const ready = gate(),
        release = gate(),
        locked = gate(),
        unlock = gate();
      const check = repository.check;
      repository.check = async (...args) => {
        if (args[2] && 'status' in args[2] && args[2].status === 'validating') {
          ready.resolve();
          await release.promise;
        }
        return check(...args);
      };
      const runner = createRunner(
        repository,
        {
          async *generate() {
            yield { delta: '资料说明。[cite:K1]' };
          },
        },
        true,
      );
      const collecting = (async () => {
        const events: StreamEvent[] = [];
        for await (const frame of runner.stream(row))
          events.push(...readFrames(frame));
        return events;
      })();
      await ready.promise;
      const blocker = db.transaction(async (tx) => {
        await lockKnowledgeMutation(tx);
        locked.resolve();
        await unlock.promise;
      });
      await locked.promise;
      const withdrawal = sources.withdraw(source.sourceId, 1, '提交前撤下');

      const waiters = async (count: number) => {
        for (let i = 0; i < 200; i++) {
          const current = (
            await pool.query(
              "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory' AND query LIKE '%parenting-knowledge-mutations%' ",
            )
          ).rows[0].n;
          if (current >= count) return;
          await delay(10);
        }
        assert.fail('未观察到维护锁排队');
      };

      try {
        await waiters(1);
        release.resolve();
        await waiters(2);
      } finally {
        release.resolve();
        unlock.resolve();
      }
      await Promise.all([blocker, withdrawal]);
      const collected = await collecting;
      assert.ok(!collected.some((event) => event.type === 'answer.final'));
      assert.ok(collected.some((event) => event.type === 'answer.retract'));
      const ended = collected.at(-1);
      assert.ok(ended?.type === 'run.ended');
      assert.notEqual(ended.status, 'completed');
      await runner.close();
      assert.notEqual((await base.get(h.owner.id, row.id)).status, 'completed');
    });
  },
);
