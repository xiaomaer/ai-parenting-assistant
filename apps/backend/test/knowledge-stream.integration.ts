import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import {
  isStreamEvent,
  todayInShanghai,
  type StreamEvent,
} from '@parenting/contracts';
import { readAuthConfig, readDatabaseUrl } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { createAuth } from '../src/auth/auth.js';
import { buildApp } from '../src/app.js';
import { readModelConfig } from '../src/models/config.js';
import type { ModelAdapter, ModelPart } from '../src/models/models.js';
import { createKnowledgeRepository } from '../src/knowledge/repository.js';
import { createFixtureVectorRepository } from '../src/knowledge/fixture-vector-repository.js';
import { lockKnowledgeMutation } from '../src/knowledge/vector-cleanup.js';
import {
  manifestHash,
  type KnowledgeManifest,
} from '../src/knowledge/manifest.js';
import {
  withFixtureKnowledge,
  type FixtureKnowledgeConfig,
} from '../src/runs/fixture-knowledge.js';
import { runRepository } from '../src/runs/repository.js';
import { createRunner } from '../src/runs/runner.js';
import { withFixturePolicy } from './helpers/knowledge-policy-fixture.js';

const fixture = JSON.parse(
  await readFile(
    new URL(
      '../../../tests/fixtures/knowledge-fictional.json',
      import.meta.url,
    ),
    'utf8',
  ),
);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function frameEvent(frame: string): StreamEvent {
  const event: unknown = JSON.parse(
    frame
      .split('\n')
      .find((line) => line.startsWith('data: '))!
      .slice(6),
  );
  assert.ok(isStreamEvent(event));
  return event;
}

test(
  'T05/T08 真实HTTP与数据库：受控生成来源复查和撤回',
  { timeout: 45000 },
  async (t) => {
    const adminUrl = readDatabaseUrl({
      DATABASE_URL: process.env.TEST_DATABASE_URL,
    });
    assert.match(new URL(adminUrl).pathname, /_test$/);
    assert.ok(
      ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(adminUrl).hostname),
    );
    const admin = createDatabase(adminUrl);
    const name = `parenting_t05_${randomUUID().replaceAll('-', '')}_test`;
    await admin.pool.query(`CREATE DATABASE "${name}"`);
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    const { db, pool } = createDatabase(url.toString());
    const config = readAuthConfig({
      BETTER_AUTH_SECRET: 'fictional-stream-secret-at-least-32-characters',
    });
    const modelConfig = {
      ...readModelConfig({ MODEL_MODE: 'fixture' }),
      rpm: 120,
      tpm: 2_000_000,
    };

    const profile = (suffix: string) => ({
      provider: 'fixture',
      model: `fictional-stream-${suffix}`,
      dimensions: 3,
      documentTask: 'RETRIEVAL_DOCUMENT',
      queryTask: 'RETRIEVAL_QUERY',
      chunkingVersion: 'paragraph-v1',
    });

    const knowledgeConfig: FixtureKnowledgeConfig = {
      profile: profile('initial'),
      vector: [1, 0, 0],
    };

    let handler: () => AsyncIterable<ModelPart> = async function* () {
      yield { delta: '第一段虚构回复。' };
      yield { delta: '第二段虚构回复。' };
    };

    const modelInputs: Parameters<ModelAdapter['generate']>[0][] = [];
    const adapter: ModelAdapter = {
      async *generate(input) {
        modelInputs.push(structuredClone(input));
        yield* handler();
      },
    };

    const services = () => ({
      db,
      auth: createAuth(db, config),
      config,
      models: {
        config: modelConfig,
        adapter,
        fixtureKnowledge: knowledgeConfig,
      },
    });

    const app = buildApp({}, services());
    const controllers = new Set<AbortController>();
    const realFetch = globalThis.fetch;
    let externalAttempts = 0;
    t.mock.method(
      globalThis,
      'fetch',
      (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const target = new URL(
          input instanceof Request ? input.url : String(input),
        );
        if (
          target.protocol !== 'http:' ||
          !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
        ) {
          externalAttempts++;
          throw new Error('本次验证禁止非回环HTTP请求');
        }
        return realFetch(input, { ...init, redirect: 'error' });
      },
    );
    t.after(async () => {
      try {
        for (const controller of controllers) controller.abort();
        await app.close();
        await pool.end();
        await admin.pool.query(`DROP DATABASE "${name}"`);
        assert.equal(
          (
            await admin.pool.query(
              'SELECT count(*) FROM pg_database WHERE datname=$1',
              [name],
            )
          ).rows[0].count,
          '0',
        );
        assert.equal(externalAttempts, 0);
      } finally {
        await admin.pool.end();
      }
    });
    await migrate(db, {
      migrationsFolder: fileURLToPath(
        new URL('../src/db/migrations', import.meta.url),
      ),
    });
    const base = await app.listen({ host: '127.0.0.1', port: 0 });
    const headers = {
      origin: config.baseURL,
      'content-type': 'application/json',
      'x-csrf-protection': '1',
    };
    let address = 100;

    const identity = async () => {
      const payload = {
        email: `stream-${randomUUID()}@example.invalid`,
        password: 'Fictional-password-2026',
        name: '虚构测试家长',
      };
      assert.equal(
        (
          await app.inject({
            method: 'POST',
            url: '/api/auth/sign-up/email',
            headers,
            payload,
            remoteAddress: `192.0.2.${address++}`,
          })
        ).statusCode,
        200,
      );
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers,
        payload,
        remoteAddress: `192.0.2.${address++}`,
      });
      assert.equal(login.statusCode, 200);
      const cookies = login.headers['set-cookie'];
      return {
        id: login.json().user.id as string,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((value) => String(value).split(';')[0])
          .join('; '),
      };
    };

    const a = await identity();
    const b = await identity();
    const sources = createKnowledgeRepository(db);
    const vectors = createFixtureVectorRepository(db);

    const body = () => ({
      operationId: randomUUID(),
      expectedVersion: 1,
      message: '虚构互动问题',
    });

    const call = (
      method: 'GET' | 'POST',
      path: string,
      payload?: object,
      cookie = a.cookie,
    ) =>
      app.inject({
        method,
        url: path,
        headers: { ...headers, cookie },
        ...(payload ? { payload } : {}),
      });

    const conversation = async (ageMonths: number | null = 6) => {
      const response = await call('POST', '/api/conversations', {
        operationId: randomUUID(),
        kind: 'temporary',
        age:
          ageMonths === null
            ? null
            : {
                kind: 'manual',
                months: ageMonths,
                observedOn: todayInShanghai(),
              },
        question: '虚构本地问题',
      });
      assert.equal(response.statusCode, 201);
      return response.json().id as string;
    };

    const data = (suffix: string, change: Partial<KnowledgeManifest> = {}) => {
      const input = {
        ...structuredClone(fixture),
        sourceId: `T05-FIXTURE-stream-${suffix}`,
        originalText: `虚构依据${suffix}，仅验证软件。`,
        ...change,
      };
      return withFixturePolicy(input, [{ ...input.age }]);
    };

    const seed = async (
      suffix: string,
      change: Partial<KnowledgeManifest> = {},
    ) => {
      const input = data(suffix, change);
      knowledgeConfig.profile = profile(suffix);
      await sources.import(input, 0);
      await vectors.index(
        input.sourceId,
        manifestHash(input),
        knowledgeConfig.profile,
        [[1, 0, 0]],
      );
      return input;
    };

    const open = async (id: string, payload = body()) => {
      const controller = new AbortController();
      controllers.add(controller);
      const response = await fetch(`${base}/api/conversations/${id}/runs`, {
        method: 'POST',
        headers: { ...headers, cookie: a.cookie },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type')!, /text\/event-stream/);
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const events: StreamEvent[] = [];

      const next = async (): Promise<StreamEvent | undefined> => {
        for (;;) {
          const boundary = buffer.indexOf('\n\n');
          if (boundary >= 0) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const event = frameEvent(frame);
            events.push(event);
            return event;
          }
          let timer: ReturnType<typeof setTimeout> | undefined;
          const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('等待SSE事件超时')),
              5000,
            );
          });
          try {
            const chunk = await Promise.race([reader.read(), timeout]);
            if (chunk.done) return undefined;
            buffer += decoder.decode(chunk.value, { stream: true });
          } finally {
            clearTimeout(timer);
          }
        }
      };

      const until = async (type: StreamEvent['type']) => {
        for (;;) {
          const event = await next();
          assert.ok(event, `未收到${type}`);
          if (event.type === type) return event;
          assert.notEqual(event.type, 'run.ended');
        }
      };

      const finish = async () => {
        while (await next()) {
          /* 持续验证直至真实HTTP结束 */
        }
        return events;
      };

      const first = await until('run.started');
      return {
        runId: first.runId,
        events,
        until,
        finish,
        close: () => {
          controller.abort();
          controllers.delete(controller);
        },
      };
    };

    const state = async (id: string) =>
      (await call('GET', `/api/runs/${id}`)).json();

    const assertRejected = async (
      stream: Awaited<ReturnType<typeof open>>,
      reason = 'CHECK_FAILED',
    ) => {
      const events = await stream.finish();
      assert.equal(
        events.some((event) => event.type === 'answer.final'),
        false,
      );
      const ended = events.at(-1)!;
      assert.equal(ended.type, 'run.ended');
      assert.equal('reason' in ended && ended.reason, reason);
      const row = await state(stream.runId);
      assert.notEqual(row.status, 'completed');
      assert.equal(row.result, null);
      return events;
    };

    await t.test(
      '真实HTTP正常流：依据和会话月龄进入替身，原型空引用/禁保存及幂等保持',
      async () => {
        const source = await seed('normal', {
          age: { minMonths: 6, maxMonths: 6 },
        });
        const id = await conversation(6);
        const payload = body();
        const count = modelInputs.length;
        const stream = await open(id, payload);
        try {
          const events = await stream.finish();
          const input = modelInputs.at(-1)!;
          assert.notEqual(typeof input, 'string');
          if (typeof input !== 'string') {
            assert.equal(input.ageMonths, 6);
            assert.equal(input.knowledge?.[0]?.text, source.originalText);
          }
          const final = events.find((event) => event.type === 'answer.final');
          assert.ok(final?.type === 'answer.final');
          assert.equal(final.result.saveAllowed, false);
          assert.ok(
            final.result.blocks.every(
              (block) => block.citationIds.length === 0,
            ),
          );
          assert.equal((await state(stream.runId)).status, 'completed');
          const duplicate = await call(
            'POST',
            `/api/conversations/${id}/runs`,
            payload,
          );
          assert.equal(duplicate.statusCode, 200);
          assert.equal(modelInputs.length, count + 1);
        } finally {
          stream.close();
        }
      },
    );
    await t.test(
      '无命中/未知年龄/客户端伪造配置拒绝，默认普通路径不启用，Google注入拒绝',
      async () => {
        const count = modelInputs.length;
        knowledgeConfig.profile = profile('missing');
        const missing = await open(await conversation());
        try {
          await assertRejected(missing);
        } finally {
          missing.close();
        }
        await seed('age-only', { age: { minMonths: 6, maxMonths: 6 } });
        const unknown = await open(await conversation(null));
        try {
          await assertRejected(unknown);
        } finally {
          unknown.close();
        }
        const id = await conversation();
        assert.equal(
          (
            await call('POST', `/api/conversations/${id}/runs`, {
              ...body(),
              fixtureKnowledge: knowledgeConfig,
            })
          ).statusCode,
          400,
        );
        assert.equal(modelInputs.length, count);
        const ordinary = buildApp(
          {},
          { ...services(), models: { config: modelConfig, adapter } },
        );
        try {
          const response = await ordinary.inject({
            method: 'POST',
            url: `/api/conversations/${id}/runs`,
            headers: { ...headers, cookie: a.cookie },
            payload: body(),
          });
          assert.equal(response.statusCode, 200);
          assert.match(response.body, /answer.final/);
          const input = modelInputs.at(-1)!;
          assert.notEqual(typeof input, 'string');
          if (typeof input !== 'string')
            assert.equal(input.knowledge, undefined);
        } finally {
          await ordinary.close();
        }
        const forbidden = buildApp(
          {},
          {
            ...services(),
            models: {
              config: { ...modelConfig, mode: 'google' },
              adapter,
              fixtureKnowledge: knowledgeConfig,
            },
          },
        );
        try {
          await assert.rejects(async () => {
            await forbidden.ready();
          }, /仅允许 fixture/);
        } finally {
          await forbidden.close();
        }
      },
    );
    await t.test('检索后生成前撤下：复用真实runner，替身调用为零', async () => {
      const source = await seed('before-start');
      const id = await conversation();
      const sessionId = (
        await pool.query('SELECT id FROM session WHERE user_id=$1 LIMIT 1', [
          a.id,
        ])
      ).rows[0].id;
      const repository = withFixtureKnowledge(
        db,
        runRepository(db, modelConfig),
        knowledgeConfig,
      );
      const created = await repository.create(a.id, sessionId, id, body());
      const context = await repository.context(a.id, created.row.id);
      assert.notEqual(typeof context, 'string');
      await sources.withdraw(source.sourceId, 1, '虚构生成前撤下');
      const count = modelInputs.length;
      const runner = createRunner(repository, adapter);
      const events: StreamEvent[] = [];
      try {
        for await (const frame of runner.stream(created.row))
          events.push(frameEvent(frame));
      } finally {
        await runner.close();
      }
      assert.equal(modelInputs.length, count);
      assert.equal(events.at(-1)?.type, 'run.ended');
      assert.equal(
        events.some((event) => event.type === 'answer.final'),
        false,
      );
      assert.equal((await state(created.row.id)).reason, 'CHECK_FAILED');
    });
    await t.test(
      '正文首片后撤下，忽略abort的迟到正文不得继续发布或落库',
      async () => {
        const source = await seed('delta');
        const gate = deferred();
        handler = async function* () {
          yield { delta: '已发布虚构片段。' };
          await gate.promise;
          yield { delta: '迟到虚构片段。' };
        };
        const stream = await open(await conversation());
        try {
          await stream.until('answer.delta');
          await sources.withdraw(source.sourceId, 1, '虚构正文撤下');
          gate.resolve();
          const events = await assertRejected(stream);
          assert.equal(
            events.filter((event) => event.type === 'answer.delta').length,
            1,
          );
          assert.ok(events.some((event) => event.type === 'answer.retract'));
        } finally {
          gate.resolve();
          stream.close();
        }
      },
    );
    await t.test(
      '摘要后上游持续等待，定时guard撤回，无需等待迟到上游',
      async () => {
        const source = await seed('reasoning');
        const gate = deferred();
        handler = async function* () {
          yield { reasoningDelta: '虚构摘要。' };
          await gate.promise;
          yield { delta: '迟到正文。' };
        };
        const stream = await open(await conversation());
        try {
          await stream.until('reasoning.delta');
          await sources.withdraw(source.sourceId, 1, '虚构等待中撤下');
          const events = await assertRejected(stream);
          assert.ok(events.some((event) => event.type === 'answer.retract'));
          assert.equal(
            events.some((event) => event.type === 'answer.delta'),
            false,
          );
        } finally {
          gate.resolve();
          stream.close();
        }
      },
    );
    await t.test('用途收紧/年龄换版/依赖支撑撤下分别阻止在途输出', async () => {
      for (const variant of ['purpose', 'age', 'dependency']) {
        let source: ReturnType<typeof data>;
        let support: ReturnType<typeof data> | undefined;
        if (variant === 'dependency') {
          support = data('support');
          await sources.import(support, 0);
          source = await seed('dependent', {
            dependencies: [
              {
                sourceId: support.sourceId,
                version: support.version,
                hash: manifestHash(support),
              },
            ],
          });
        } else source = await seed(`variant-${variant}`);
        const gate = deferred();
        handler = async function* () {
          yield { delta: '虚构第一片。' };
          await gate.promise;
          yield { delta: '不得发布片。' };
        };
        const stream = await open(await conversation());
        try {
          await stream.until('answer.delta');
          if (support)
            await sources.withdraw(support.sourceId, 1, '虚构支撑撤下');
          else {
            const changed = structuredClone(source);
            changed.version = 'v2';
            if (variant === 'purpose')
              changed.retrievalPolicy.purposes.localRetrieval.status = 'denied';
            else
              changed.retrievalPolicy.chunks[0]!.age = {
                minMonths: 24,
                maxMonths: 24,
              };
            await sources.import(changed, 1);
          }
          gate.resolve();
          await assertRejected(stream);
          assert.equal(
            stream.events.filter((event) => event.type === 'answer.delta')
              .length,
            1,
          );
        } finally {
          gate.resolve();
          stream.close();
        }
      }
    });
    await t.test(
      '来源检查数据库故障关闭运行，SSE不泄露SQL或资料正文',
      async () => {
        await seed('db-error');
        const gate = deferred();
        handler = async function* () {
          yield { delta: '虚构临时片段。' };
          await gate.promise;
          yield { delta: '迟到片段。' };
        };
        const stream = await open(await conversation());
        try {
          await stream.until('answer.delta');
          await pool.query(
            'ALTER TABLE knowledge_documents RENAME TO fixture_unavailable_knowledge_documents',
          );
          gate.resolve();
          await assertRejected(stream, 'INTERRUPTED');
          assert.doesNotMatch(
            JSON.stringify(stream.events),
            /SELECT|knowledge_documents|Failed query|example\.invalid/,
          );
        } finally {
          await pool.query(
            'ALTER TABLE fixture_unavailable_knowledge_documents RENAME TO knowledge_documents',
          );
          gate.resolve();
          stream.close();
        }
      },
    );
    await t.test(
      '取消与归属保持：B不可读/取消A，A停止后知识变化不覆盖终态',
      async () => {
        const source = await seed('cancel');
        const gate = deferred();
        handler = async function* () {
          yield { delta: '可撤回虚构片段。' };
          await gate.promise;
          yield { delta: '停止后迟到片段。' };
        };
        const stream = await open(await conversation());
        try {
          await stream.until('answer.delta');
          assert.equal(
            (
              await call(
                'GET',
                `/api/runs/${stream.runId}`,
                undefined,
                b.cookie,
              )
            ).statusCode,
            404,
          );
          assert.equal(
            (
              await call(
                'POST',
                `/api/runs/${stream.runId}/cancel`,
                {},
                b.cookie,
              )
            ).statusCode,
            404,
          );
          assert.equal(
            (await call('POST', `/api/runs/${stream.runId}/cancel`, {})).json()
              .status,
            'cancelled',
          );
          await sources.withdraw(source.sourceId, 1, '虚构取消后撤下');
          gate.resolve();
          await assertRejected(stream, 'USER_CANCELLED');
          assert.equal((await state(stream.runId)).status, 'cancelled');
        } finally {
          gate.resolve();
          stream.close();
        }
      },
    );
    await t.test(
      '最后核验回调失败时，run完成写入随外层知识事务回滚',
      async () => {
        await seed('commit-rollback');
        const id = await conversation();
        const sessionId = (
          await pool.query('SELECT id FROM session WHERE user_id=$1 LIMIT 1', [
            a.id,
          ])
        ).rows[0].id;
        const repository = runRepository(db, modelConfig);
        const created = await repository.create(a.id, sessionId, id, body());
        const hits = await vectors.search(
          knowledgeConfig.profile,
          knowledgeConfig.vector,
          6,
        );
        const ids = hits.map((hit) => hit.chunk.id);
        let emptyCommitted = false;
        await assert.rejects(
          vectors.commitWithCitations([], [], 6, async () => {
            emptyCommitted = true;
          }),
          { code: 'KNOWLEDGE_REQUIRED' },
        );
        assert.equal(emptyCommitted, false);
        await assert.rejects(
          vectors.commitWithCitations(ids, ids, 6, async (tx) => {
            const row = await repository.checkInTransaction(
              tx,
              a.id,
              created.row.id,
              {
                result: {
                  messageId: randomUUID(),
                  blocks: [
                    {
                      blockId: randomUUID(),
                      order: 1,
                      type: 'context',
                      text: '虚构待回滚结果。',
                      citationIds: [],
                      appliesTo: 'general',
                    },
                  ],
                  answerType: 'prototype',
                  prototype: true,
                  saveAllowed: false,
                },
              },
            );
            assert.equal(row.status, 'completed');
            throw new Error('虚构最后提交故障');
          }),
          /虚构最后提交故障/,
        );
        const row = await repository.get(a.id, created.row.id);
        assert.equal(row.status, 'running');
        assert.equal(row.result, null);
        await repository.stop(a.id, created.row.id, 'INTERRUPTED', 'failed');
      },
    );
    await t.test(
      '可观察锁等待：撤下先于最终提交，最终结果不能落库',
      async () => {
        const source = await seed('final-race');
        const modelGate = deferred();
        const lockGate = deferred();
        const locked = deferred();
        handler = async function* () {
          yield { delta: '临界区前虚构片段。' };
          await modelGate.promise;
        };
        const stream = await open(await conversation());
        const pending: Promise<unknown>[] = [];
        let blocker: Promise<void> | undefined;

        const waits = async (count: number) => {
          const end = Date.now() + 3000;
          while (Date.now() < end) {
            const row = (
              await pool.query(
                "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory' AND query LIKE '%parenting-knowledge-mutations%'",
              )
            ).rows[0];
            if (Number(row.count) >= count) return;
            await delay(10);
          }
          assert.fail('未观察到知识维护锁的预期排队');
        };

        try {
          await stream.until('answer.delta');
          blocker = db.transaction(async (tx) => {
            await lockKnowledgeMutation(tx);
            locked.resolve();
            await lockGate.promise;
          });
          await locked.promise;
          pending.push(
            sources.withdraw(source.sourceId, 1, '虚构最终提交竞争'),
          );
          await waits(1);
          modelGate.resolve();
          await waits(2);
          lockGate.resolve();
          await Promise.all([blocker, ...pending]);
          await assertRejected(stream);
          assert.equal((await state(stream.runId)).status, 'rejected');
        } finally {
          modelGate.resolve();
          lockGate.resolve();
          await Promise.allSettled([...(blocker ? [blocker] : []), ...pending]);
          stream.close();
        }
      },
    );
  },
);
