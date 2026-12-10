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
      '安全响应头早于挂起的embedding，前端无需等待检索',
      async () => {
        const entered = gate(),
          release = gate();
        knowledge.embed = async () => {
          entered.resolve();
          await release.promise;
          return testVector();
        };
        const id = await conversation();
        const response = await post(id, request('孩子无法呼吸'));
        try {
          assert.equal(response.status, 200);
          assert.equal(
            response.headers.get(safetyNoticeHeader),
            'urgent-support',
          );
          await entered.promise;
        } finally {
          release.resolve();
        }
        const events = await read(response);
        assertStopped(events, 'KNOWLEDGE_UNAVAILABLE');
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

    await t.test(
      '运行并发限制仍存在，同操作无重复embedding且生成额度不预留',
      async () => {
        await seed('concurrency');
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
          0,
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
          const entered = gate(),
            release = gate();
          knowledge.embed = async () => {
            entered.resolve();
            await release.promise;
            return testVector();
          };
          if (kind === 'timeout') config.timeoutMs = 400;
          const id = await conversation();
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
                        : 'KNOWLEDGE_UNAVAILABLE',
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
                  'SELECT count(*)::int AS n FROM run_knowledge WHERE run_id=$1',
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
        assertStopped(readFrames(result.body), reason);
        assert.equal(counts.generations, 0);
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
            assert.fail('不应调用生成');
            yield { delta: '' };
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
      assertStopped(await collecting);
      await runner.close();
      assert.notEqual((await base.get(h.owner.id, row.id)).status, 'completed');
    });
  },
);
