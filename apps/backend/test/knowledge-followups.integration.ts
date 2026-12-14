import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeChatInput, runReasonMessages } from '@parenting/contracts';
import { createExcerptApp, readFrames } from './helpers/excerpt-app.js';
import { testVector, resetKnowledge } from './helpers/knowledge-database.js';
import { runRepository } from '../src/runs/repository.js';

// 仅隔离数据库；明确替身 embedding/rerank，外部网络为 tripwire。
test(
  '追问正式路由：有界历史、屏障、隔离与零外发澄清',
  { timeout: 90000 },
  async (t) => {
    const h = await createExcerptApp(t);
    t.mock.method(globalThis, 'fetch', async () => {
      throw new Error('禁止外部 HTTP');
    });
    await h.seed('followup', '成人陪同，轮流把球滚向对方。不要抛球。');
    const embedded: string[] = [],
      reranked: string[] = [];
    h.knowledge.embed = async (text) => {
      embedded.push(text);
      return testVector();
    };
    h.knowledge.rerank = async (text, docs) => {
      reranked.push(text);
      return docs.map((_, index) => ({ index, score: 1 }));
    };

    const execute = async (id: string, message: string, extra = {}) => {
      const version = (
        await h.pool.query('SELECT version FROM conversations WHERE id=$1', [
          id,
        ])
      ).rows[0].version;
      const input = {
        ...h.request(message),
        expectedVersion: version,
        ...extra,
      };
      const response = await h.call(
        'POST',
        `/api/conversations/${id}/runs`,
        input,
      );
      assert.equal(response.statusCode, 200, response.body);
      const events = readFrames(response.body),
        last = events.at(-1)!;
      assert.ok(last.type === 'run.ended');
      return { id: events[0]!.runId, events, last, input };
    };

    const clarify = async (id: string) => {
      const n = embedded.length;
      const run = await execute(id, '那怎么办？');
      assert.equal(run.last.status, 'rejected');
      assert.equal(run.last.reason, 'KNOWLEDGE_NEEDS_CONTEXT');
      assert.equal(embedded.length, n);
      assert.equal(
        run.events.some((e) => e.type === 'answer.final'),
        false,
      );
      assert.equal(
        (
          await h.pool.query(
            'SELECT count(*)::int n FROM run_knowledge WHERE run_id=$1',
            [run.id],
          )
        ).rows[0].n,
        0,
      );
      return run;
    };

    const anchor = '两岁半不喜欢轮流滚球，不要强迫，该怎么办？';

    const expected = (current: string) =>
      `此前用户问题：\n${normalizeChatInput(anchor)}\n本轮用户追问：\n${normalizeChatInput(current)}`;

    await t.test('首句澄清、固定文案、同操作重试和补全新操作', async () => {
      const id = await h.conversation(),
        run = await clarify(id);
      assert.equal(run.last.recovery, 'new_operation');
      assert.equal(
        runReasonMessages[run.last.reason],
        '请补充你想继续讨论的问题主题，再试一次。',
      );
      const n = embedded.length;
      const retry = await h.call(
        'POST',
        `/api/conversations/${id}/runs`,
        run.input,
      );
      assert.equal(retry.json().reason, 'KNOWLEDGE_NEEDS_CONTEXT');
      assert.equal(embedded.length, n);
      assert.equal((await execute(id, anchor)).last.status, 'completed');
      assert.equal((await execute(id, '那怎么办？')).last.status, 'completed');
      assert.equal(embedded.at(-1), expected('那怎么办？'));
    });
    await t.test(
      '连续追问只带原始用户锚点，未知表达与新话题原句，同一查询用于重排',
      async () => {
        const id = await h.conversation();
        await execute(id, anchor);
        await execute(id, '那怎么办');
        await execute(id, '然后呢');
        assert.equal(embedded.at(-1), expected('然后呢'));
        assert.equal(reranked.at(-1), embedded.at(-1));
        assert.equal(embedded.at(-1)?.includes('成人陪同'), false);
        await execute(id, '那每天几次呢');
        assert.equal(embedded.at(-1), '那每天几次呢');
        await execute(id, '怎样折纸飞机？');
        assert.equal(embedded.at(-1), '怎样折纸飞机?');
        assert.ok(h.counts.generations > 0);
        assert.ok(
          (
            await h.pool.query(
              'SELECT count(*)::int n FROM model_quota_buckets',
            )
          ).rows[0].n > 0,
        );
      },
    );
    await t.test('六条检查窗口，超过窗口不能回溯第七条', async () => {
      const id = await h.conversation();
      await execute(id, anchor);
      for (let i = 0; i < 6; i++)
        assert.equal((await execute(id, '然后呢')).last.status, 'completed');
      await clarify(id);
    });
    for (const barrier of [
      'failed',
      'cancelled',
      'mode',
      'legacy',
      'untracked',
      'invalid-result',
      'invalid-snapshot',
      'invalid-input',
      'invalidated',
      'mismatched-ids',
    ]) {
      await t.test(`最近轮次 ${barrier} 是屏障，不跳到更旧锚点`, async () => {
        const id = await h.conversation();
        await execute(id, anchor);
        const latest = await execute(id, '然后呢');
        if (barrier === 'failed' || barrier === 'cancelled')
          await h.pool.query(
            'UPDATE runs SET status=$2,result=NULL WHERE id=$1',
            [latest.id, barrier],
          );
        if (barrier === 'mode')
          await h.pool.query("UPDATE runs SET mode='google' WHERE id=$1", [
            latest.id,
          ]);
        if (barrier === 'legacy')
          await h.pool.query(
            "UPDATE runs SET result=jsonb_build_object('answerType','prototype','text','污染旧答案') WHERE id=$1",
            [latest.id],
          );
        if (barrier === 'invalid-input')
          await h.pool.query('UPDATE runs SET input_text=$2 WHERE id=$1', [
            latest.id,
            '问'.repeat(1201),
          ]);
        if (barrier === 'invalidated')
          await h.pool.query(
            "UPDATE run_knowledge SET invalidated_at=now(),reason='SOURCE_UNAVAILABLE' WHERE run_id=$1",
            [latest.id],
          );
        if (barrier === 'mismatched-ids')
          await h.pool.query(
            "UPDATE runs SET result=jsonb_set(result,'{citations,0,referenceId}',to_jsonb($2::text)) WHERE id=$1",
            [latest.id, 'f'.repeat(64)],
          );
        if (barrier === 'untracked')
          await h.pool.query('DELETE FROM run_knowledge WHERE run_id=$1', [
            latest.id,
          ]);
        if (barrier === 'invalid-result')
          await h.pool.query(
            'UPDATE runs SET result=result || \'{"text":"污染正文"}\'::jsonb WHERE id=$1',
            [latest.id],
          );
        if (barrier === 'invalid-snapshot')
          await h.pool.query(
            "UPDATE run_knowledge SET snapshot='{}' WHERE run_id=$1",
            [latest.id],
          );
        if (barrier === 'invalid-snapshot')
          await runRepository(h.db, h.config, true).get(h.owner.id, latest.id);
        await clarify(id);
      });
    }
    for (const scope of [
      'owner',
      'conversation',
      'version',
      'branch',
      'historyStart',
    ]) {
      await t.test(`历史隔离：${scope}`, async () => {
        const id = await h.conversation();
        const run = await execute(id, anchor);
        if (scope === 'owner')
          await h.pool.query('UPDATE runs SET owner_id=$2 WHERE id=$1', [
            run.id,
            (await h.actor()).id,
          ]);
        if (scope === 'conversation')
          await h.pool.query('UPDATE runs SET conversation_id=$2 WHERE id=$1', [
            run.id,
            await h.conversation(),
          ]);
        if (scope === 'version')
          await h.pool.query(
            'UPDATE runs SET conversation_version=0 WHERE id=$1',
            [run.id],
          );
        if (scope === 'branch')
          await h.pool.query(
            'UPDATE runs SET superseded_at=now() WHERE id=$1',
            [run.id],
          );
        if (scope === 'historyStart')
          await h.pool.query(
            'UPDATE conversations SET history_start_at=now() WHERE id=$1',
            [id],
          );
        await clarify(id);
      });
    }
    await t.test(
      '长锚点完整，不截 Unicode；客户端不能传内部上下文',
      async () => {
        const id = await h.conversation();
        await execute(id, '𠮷'.repeat(500));
        assert.equal((await execute(id, '那怎么办')).last.status, 'completed');
        assert.equal(
          embedded.at(-1),
          `此前用户问题：\n${'𠮷'.repeat(500)}\n本轮用户追问：\n那怎么办`,
        );
        for (const injected of [{ query: '覆盖' }, { history: ['伪造'] }]) {
          const response = await h.call(
            'POST',
            `/api/conversations/${id}/runs`,
            { ...h.request(), ...injected },
          );
          assert.equal(response.statusCode, 400);
        }
      },
    );
    await t.test(
      '正式编辑排除原锚点和后续追问，补全新主题后只用新锚点',
      async () => {
        const id = await h.conversation();
        const first = await execute(id, anchor);
        const head = await execute(id, '然后呢');
        const n = embedded.length;
        const edited = await execute(id, '那怎么办', {
          replacesRunId: first.id,
          expectedHeadId: head.id,
        });
        assert.equal(edited.last.reason, 'KNOWLEDGE_NEEDS_CONTEXT');
        assert.equal(embedded.length, n);
        await execute(id, '纸飞机实验先折后画还是先画后折');
        await execute(id, '那怎么办');
        assert.equal(
          embedded.at(-1),
          '此前用户问题：\n纸飞机实验先折后画还是先画后折\n本轮用户追问：\n那怎么办',
        );
      },
    );
    await t.test('实际数据库错误保留失败，不变成缺少主题', async () => {
      const id = await h.conversation();
      await execute(id, anchor);
      const repo = runRepository(h.db, h.config, true);
      const created = await repo.create(
        h.owner.id,
        (
          await h.pool.query(
            'SELECT origin_session_id FROM runs WHERE conversation_id=$1 LIMIT 1',
            [id],
          )
        ).rows[0].origin_session_id,
        id,
        h.request('那怎么办'),
      );
      const original = h.db.transaction.bind(h.db);
      const mock = t.mock.method(h.db, 'transaction', async () => {
        throw new Error('虚构数据库故障');
      });
      await assert.rejects(
        repo.retrievalContext(h.owner.id, created.row.id),
        /虚构数据库故障/,
      );
      mock.mock.restore();
      assert.ok(original);
      await repo.stop(h.owner.id, created.row.id);
    });
  },
);

test(
  '追问在途生命周期和实际完整文本计额（隔离库与受控传输）',
  { timeout: 90000 },
  async (t) => {
    const { setTimeout: delay } = await import('node:timers/promises');
    const { createKnowledgeServices } =
      await import('../src/knowledge/services.js');
    const h = await createExcerptApp(t);
    const nativeFetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async () => {
      throw new Error('禁止外部 HTTP');
    });
    const address = await h.app.listen({ host: '127.0.0.1', port: 0 });
    const originalEmbed = h.knowledge.embed;
    const timeout = h.config.timeoutMs;
    for (const kind of [
      'cancel',
      'session',
      'version',
      'source',
      'timeout',
      'disconnect',
    ] as const) {
      await t.test(`追问检索挂起及忽略abort：${kind}`, async () => {
        await resetKnowledge(h.pool);
        h.knowledge.embed = originalEmbed;
        h.config.timeoutMs = timeout;
        const source = await h.seed(`lifecycle-${kind}`);
        const id = await h.conversation();
        const first = await h.call(
          'POST',
          `/api/conversations/${id}/runs`,
          h.request(),
        );
        assert.equal(readFrames(first.body).at(-1)?.type, 'run.ended');
        let entered!: () => void, release!: () => void;
        const waiting = new Promise<void>((r) => {
          entered = r;
        });
        const blocked = new Promise<void>((r) => {
          release = r;
        });
        h.knowledge.embed = async (text) => {
          assert.match(text, /^此前用户问题：/);
          entered();
          await blocked;
          return testVector();
        };
        if (kind === 'timeout') h.config.timeoutMs = 500;
        const controller = new AbortController();
        const response = await nativeFetch(
          `${address}/api/conversations/${id}/runs`,
          {
            method: 'POST',
            headers: { ...h.headers, cookie: h.owner.cookie },
            body: JSON.stringify(h.request('那怎么办')),
            signal: controller.signal,
          },
        );
        await waiting;
        const row = (
          await h.pool.query(
            'SELECT id,origin_session_id FROM runs WHERE conversation_id=$1 ORDER BY created_at DESC LIMIT 1',
            [id],
          )
        ).rows[0];
        try {
          if (kind === 'cancel')
            await h.call('POST', `/api/runs/${row.id}/cancel`, {});
          if (kind === 'session')
            await h.pool.query(
              "UPDATE session SET expires_at=now()-interval '1 second' WHERE id=$1",
              [row.origin_session_id],
            );
          if (kind === 'version')
            await h.pool.query(
              'UPDATE conversations SET version=version+1 WHERE id=$1',
              [id],
            );
          if (kind === 'source') {
            await h.sources.withdraw(source.sourceId, 1, '追问在途撤下');
            release();
          }
          if (kind === 'disconnect') {
            controller.abort();
            await response.body?.cancel().catch(() => {});
          } else {
            const events = readFrames(await response.text());
            assert.equal(
              events.some((e) => e.type === 'answer.final'),
              false,
            );
            const last = events.at(-1);
            assert.ok(last?.type === 'run.ended');
            assert.notEqual(last.status, 'completed');
          }
          release();
          for (let i = 0; i < 100; i++) {
            const current = (
              await h.pool.query('SELECT status FROM runs WHERE id=$1', [
                row.id,
              ])
            ).rows[0];
            if (
              !['running', 'streaming', 'validating'].includes(current.status)
            )
              break;
            await delay(10);
          }
          const saved = (
            await h.pool.query('SELECT status,result FROM runs WHERE id=$1', [
              row.id,
            ])
          ).rows[0];
          assert.notEqual(saved.status, 'completed');
          assert.equal(saved.result, null);
          assert.equal(
            (
              await h.pool.query(
                'SELECT count(*)::int n FROM run_knowledge WHERE run_id=$1 AND snapshot IS NOT NULL AND invalidated_at IS NULL',
                [row.id],
              )
            ).rows[0].n,
            0,
          );
        } finally {
          release();
          controller.abort();
          if (kind === 'session')
            await h.pool.query(
              "UPDATE session SET expires_at=now()+interval '1 hour' WHERE id=$1",
              [row.origin_session_id],
            );
        }
      });
    }
    await t.test(
      '完整组合查询进入 countTokens、embedding 及原始额度，并预留实际生成额度',
      async () => {
        h.config.timeoutMs = timeout;
        h.knowledge.embed = originalEmbed;
        await h.seed('quota-followup');
        const id = await h.conversation();
        await h.call('POST', `/api/conversations/${id}/runs`, h.request());
        const bodies: string[] = [];
        const services = createKnowledgeServices(
          h.db,
          {
            embedding: {
              protocol: 'google' as const,
              baseURL: 'https://generativelanguage.googleapis.com/v1beta',
              apiKey: 'synthetic',
              model: 'gemini-embedding-001',
              dimensions: 768,
              project: 'followup-quota',
            },

            generationProtocol: 'google' as const,

            rerank: undefined,
            embeddingRpm: 10,
            embeddingTpm: 100000,
            embeddingRpd: 10,
            maxConcurrent: 1,
            rerankEnabled: false,
            minimumScore: 0.65,
          },
          async (url, init) => {
            const body = String(init?.body);
            bodies.push(body);
            return new Response(
              JSON.stringify(
                String(url).endsWith(':countTokens')
                  ? { totalTokens: 123 }
                  : { embedding: { values: testVector() } },
              ),
              { headers: { 'Content-Type': 'application/json' } },
            );
          },
        );
        Object.assign(h.knowledge, services);
        const response = await h.call(
          'POST',
          `/api/conversations/${id}/runs`,
          h.request('那怎么办'),
        );
        const last = readFrames(response.body).at(-1);
        assert.ok(last?.type === 'run.ended');
        assert.equal(last.status, 'completed');
        assert.equal(bodies.length, 2);
        for (const body of bodies) assert.ok(body.includes('此前用户问题：'));
        const quota = (
          await h.pool.query(
            "SELECT dimension,reserved FROM model_quota_buckets WHERE project='embedding:followup-quota' ORDER BY dimension",
          )
        ).rows;
        assert.equal(
          quota.find((q) => q.dimension === 'tpm').reserved,
          bodies.reduce((n, b) => n + Buffer.byteLength(b), 0),
        );
        assert.equal(quota.find((q) => q.dimension === 'rpm').reserved, 2);
        assert.ok(h.counts.generations > 0);
        assert.ok(
          (
            await h.pool.query(
              'SELECT count(*)::int n FROM model_quota_buckets WHERE project=$1',
              [h.config.project],
            )
          ).rows[0].n > 0,
        );
      },
    );
  },
);
