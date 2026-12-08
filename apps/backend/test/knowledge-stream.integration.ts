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
  { timeout: 90000 },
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

    const finishRun = async (id: string, payload = body()) => {
      handler = async function* () {
        yield { reasoningDelta: '虚构持久摘要。' };
        yield { delta: '虚构持久回答。' };
      };
      const stream = await open(id, payload);
      try {
        const events = await stream.finish();
        assert.ok(
          events.some((event) => event.type === 'answer.final'),
          JSON.stringify(events),
        );
        return stream.runId;
      } finally {
        stream.close();
      }
    };

    await t.test(
      '0006旧库升级与重复迁移保留旧回答，不猜测绑定；受控上下文不复用旧记录',
      async () => {
        const plain = buildApp(
          {},
          { ...services(), models: { config: modelConfig, adapter } },
        );
        const id = await conversation();
        let legacy = '';
        try {
          handler = async function* () {
            yield { delta: '虚构未追踪旧回答。' };
          };
          const response = await plain.inject({
            method: 'POST',
            url: `/api/conversations/${id}/runs`,
            headers: { ...headers, cookie: a.cookie },
            payload: body(),
          });
          assert.equal(response.statusCode, 200);
          legacy = (
            await pool.query('SELECT id FROM runs WHERE conversation_id=$1', [
              id,
            ])
          ).rows[0].id;
          await pool.query('DROP TABLE run_knowledge');
          await pool.query(
            'DELETE FROM drizzle.__drizzle_migrations WHERE id=(SELECT max(id) FROM drizzle.__drizzle_migrations)',
          );
          for (let i = 0; i < 2; i++)
            await migrate(db, {
              migrationsFolder: fileURLToPath(
                new URL('../src/db/migrations', import.meta.url),
              ),
            });
          assert.equal(
            (await pool.query('SELECT count(*) FROM run_knowledge')).rows[0]
              .count,
            '0',
          );
          const old = (
            await plain.inject({
              method: 'GET',
              url: `/api/runs/${legacy}`,
              headers: { ...headers, cookie: a.cookie },
            })
          ).json();
          assert.equal(old.knowledge.state, 'untracked');
          assert.equal(old.result.text, '虚构未追踪旧回答。');
        } finally {
          await plain.close();
        }
        await seed('history-legacy');
        await finishRun(id);
        const input = modelInputs.at(-1)!;
        assert.notEqual(typeof input, 'string');
        if (typeof input !== 'string') assert.equal(input.messages.length, 1);
        assert.equal(
          (
            await pool.query(
              'SELECT count(*) FROM run_knowledge WHERE run_id=$1',
              [legacy],
            )
          ).rows[0].count,
          '0',
        );
      },
    );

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
      '依据与完成原子提交，重建应用后所有读取入口仍能识别失效',
      async () => {
        const source = await seed('history-read');
        const id = await conversation();
        const payload = body();
        const runId = await finishRun(id, payload);
        const stored = (
          await pool.query(
            'SELECT snapshot FROM run_knowledge WHERE run_id=$1',
            [runId],
          )
        ).rows[0].snapshot;
        assert.equal(stored.purpose, 'localRetrieval');
        assert.equal(stored.ageMonths, 6);
        assert.equal(stored.chunks[0].sourceId, source.sourceId);
        assert.equal(stored.chunks[0].version, source.version);
        assert.equal(stored.chunks[0].sourceHash, manifestHash(source));
        assert.equal(
          JSON.stringify(stored).includes(source.originalText),
          false,
        );
        const restarted = buildApp(
          {},
          { ...services(), models: { config: modelConfig, adapter } },
        );
        try {
          const before = await restarted.inject({
            method: 'GET',
            url: `/api/runs/${runId}`,
            headers: { ...headers, cookie: a.cookie },
          });
          assert.equal(before.json().knowledge.state, 'verified');
          const count = modelInputs.length;
          await sources.withdraw(source.sourceId, 1, '虚构历史来源撤下');
          const checks = [
            ['GET', `/api/runs/${runId}`, undefined],
            ['GET', `/api/conversations/${id}/runs/latest`, undefined],
            ['POST', `/api/runs/${runId}/cancel`, {}],
            ['POST', `/api/conversations/${id}/runs`, payload],
          ] as const;
          for (const [method, url, input] of checks) {
            const response = await restarted.inject({
              method,
              url,
              headers: { ...headers, cookie: a.cookie },
              ...(input ? { payload: input } : {}),
            });
            assert.equal(response.statusCode, 200);
            assert.equal(response.json().status, 'completed');
            assert.equal(response.json().result, null);
            assert.equal(response.json().knowledge.state, 'invalidated');
            assert.equal(
              response.json().knowledge.reason,
              'SOURCE_UNAVAILABLE',
            );
            assert.ok(
              !Number.isNaN(Date.parse(response.json().knowledge.checkedAt)),
            );
            assert.equal(response.body.includes('虚构持久回答'), false);
            assert.equal(response.body.includes(source.originalText), false);
          }
          const history = await call(
            'GET',
            `/api/conversations/${id}/messages`,
          );
          assert.equal(history.json().items[0].result, null);
          assert.equal(history.json().items[0].inputText, payload.message);
          assert.ok(history.json().items[0].createdAt);
          // 旧版接口也必须经过相同投影，不依赖前端是否显示入口。
          await pool.query('UPDATE runs SET superseded_at=now() WHERE id=$1', [
            runId,
          ]);
          const versions = await call(
            'GET',
            `/api/conversations/${id}/messages/versions`,
          );
          assert.equal(versions.json().items[0].result, null);
          assert.equal(versions.json().items[0].knowledge.state, 'invalidated');
          for (const url of [
            `/api/runs/${runId}`,
            `/api/conversations/${id}/messages`,
            `/api/conversations/${id}/messages/versions`,
            `/api/conversations/${id}/runs/latest`,
          ])
            assert.equal(
              (await call('GET', url, undefined, b.cookie)).statusCode,
              404,
            );
          assert.equal(
            (await call('POST', `/api/runs/${runId}/cancel`, {}, b.cookie))
              .statusCode,
            404,
          );
          assert.equal(modelInputs.length, count);
          assert.ok(
            (await pool.query('SELECT result FROM runs WHERE id=$1', [runId]))
              .rows[0].result,
          );
        } finally {
          await restarted.close();
        }
      },
    );

    await t.test(
      '绑定写入失败不产生completed或半份依据，可在下轮恢复生成',
      async () => {
        await seed('history-bind-failure');
        const id = await conversation();
        await pool.query(
          `CREATE FUNCTION fail_fixture_binding() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.snapshot IS NOT NULL THEN RAISE EXCEPTION 'fictional binding failure'; END IF; RETURN NEW; END $$`,
        );
        await pool.query(
          'CREATE TRIGGER fail_fixture_binding BEFORE INSERT ON run_knowledge FOR EACH ROW EXECUTE FUNCTION fail_fixture_binding()',
        );
        let runId = '';
        try {
          const stream = await open(id);
          runId = stream.runId;
          try {
            await assertRejected(stream, 'INTERRUPTED');
          } finally {
            stream.close();
          }
          const row = (
            await pool.query('SELECT status,result FROM runs WHERE id=$1', [
              runId,
            ])
          ).rows[0];
          assert.equal(row.result, null);
          assert.notEqual(row.status, 'completed');
          assert.equal(
            (
              await pool.query(
                'SELECT count(*) FROM run_knowledge WHERE run_id=$1',
                [runId],
              )
            ).rows[0].count,
            '0',
          );
        } finally {
          await pool.query(
            'DROP TRIGGER fail_fixture_binding ON run_knowledge',
          );
          await pool.query('DROP FUNCTION fail_fixture_binding()');
        }
        assert.equal(
          (await state(await finishRun(id))).knowledge.state,
          'verified',
        );
      },
    );

    await t.test(
      '窗口外直接依据失效也重置整段，间接历史不回流，新批准不复活旧回答',
      async () => {
        const original = await seed('history-root');
        const id = await conversation();
        const first = await finishRun(id);
        const replacement = await seed('history-descendants');
        const descendants: string[] = [];
        for (let i = 0; i < 7; i++)
          descendants.push(
            await finishRun(id, { ...body(), message: `虚构后续问题${i}` }),
          );
        const independentId = await conversation();
        const independent = await finishRun(independentId);
        const start = (await call('GET', `/api/conversations/${id}`)).json();
        const count = modelInputs.length;
        await sources.withdraw(original.sourceId, 1, '虚构窗口外依据撤下');
        await sources.withdraw(original.sourceId, 1, '虚构窗口外依据撤下');
        const detail = (await call('GET', `/api/conversations/${id}`)).json();
        assert.equal(detail.version, 2);
        assert.equal(detail.subjectName, start.subjectName);
        assert.deepEqual(detail.age, start.age);
        assert.equal(
          (await state(first)).knowledge.reason,
          'SOURCE_UNAVAILABLE',
        );
        for (const runId of descendants) {
          const row = await state(runId);
          assert.equal(row.status, 'completed');
          assert.equal(row.result, null);
          assert.equal(row.knowledge.reason, 'CONTEXT_RESET');
        }
        assert.equal((await state(independent)).knowledge.state, 'verified');
        assert.equal(
          (await call('GET', `/api/conversations/${independentId}`)).json()
            .version,
          1,
        );
        const conflict = await call(
          'POST',
          `/api/conversations/${id}/runs`,
          body(),
        );
        assert.equal(conflict.statusCode, 409);
        assert.equal(modelInputs.length, count);
        const fresh = await finishRun(id, { ...body(), expectedVersion: 2 });
        const input = modelInputs.at(-1)!;
        assert.notEqual(typeof input, 'string');
        if (typeof input !== 'string') {
          assert.equal(input.ageMonths, 6);
          assert.equal(input.messages.length, 1);
          assert.equal(input.knowledge?.[0]?.sourceId, replacement.sourceId);
        }
        const renewed = { ...original, version: '2.0.0' };
        await sources.import(renewed, 2);
        knowledgeConfig.profile = profile('history-renewed');
        await vectors.index(
          renewed.sourceId,
          manifestHash(renewed),
          knowledgeConfig.profile,
          [[1, 0, 0]],
        );
        assert.equal((await state(first)).knowledge.state, 'invalidated');
        assert.equal((await state(fresh)).knowledge.state, 'verified');
        assert.equal(
          (await call('GET', `/api/conversations/${id}`)).json().version,
          2,
        );
        const latest = await finishRun(id, { ...body(), expectedVersion: 2 });
        const snapshot = (
          await pool.query(
            'SELECT snapshot FROM run_knowledge WHERE run_id=$1',
            [latest],
          )
        ).rows[0].snapshot;
        assert.equal(snapshot.chunks[0].version, '2.0.0');
      },
    );

    await t.test(
      '失效传播写入失败时，来源/原文/向量/绑定/会话共同回滚',
      async () => {
        const source = await seed('history-reset-failure');
        const id = await conversation();
        const runId = await finishRun(id);
        await pool.query(
          `CREATE FUNCTION fail_fixture_reset() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fictional reset failure'; END $$`,
        );
        await pool.query(
          'CREATE TRIGGER fail_fixture_reset BEFORE UPDATE ON conversations FOR EACH ROW EXECUTE FUNCTION fail_fixture_reset()',
        );
        try {
          await assert.rejects(
            sources.withdraw(source.sourceId, 1, '虚构重置失败'),
          );
          const status = await sources.status(source.sourceId);
          assert.equal(status.status, 'active');
          assert.equal(status.revision, 1);
          assert.equal(
            (
              await pool.query(
                'SELECT original_text FROM knowledge_document_versions WHERE source_id=$1',
                [source.sourceId],
              )
            ).rows[0].original_text,
            source.originalText,
          );
          assert.equal(
            (
              await pool.query(
                'SELECT count(*) FROM knowledge_chunk_vectors WHERE source_id=$1',
                [source.sourceId],
              )
            ).rows[0].count,
            '1',
          );
          assert.equal((await state(runId)).knowledge.state, 'verified');
          assert.equal(
            (await call('GET', `/api/conversations/${id}`)).json().version,
            1,
          );
        } finally {
          await pool.query('DROP TRIGGER fail_fixture_reset ON conversations');
          await pool.query('DROP FUNCTION fail_fixture_reset()');
        }
        await sources.withdraw(source.sourceId, 1, '虚构重置失败');
        assert.equal((await state(runId)).knowledge.state, 'invalidated');
        assert.equal(
          (await call('GET', `/api/conversations/${id}`)).json().version,
          2,
        );
      },
    );

    await t.test(
      '历史核验临时故障返回不可核验，不泄露SQL或永久重置，恢复后重查',
      async () => {
        await seed('history-read-fault');
        const id = await conversation();
        const payload = body();
        const runId = await finishRun(id, payload);
        const count = modelInputs.length;
        await pool.query(
          'ALTER TABLE knowledge_documents RENAME TO fixture_history_hidden_documents',
        );
        try {
          for (const response of [
            await call('GET', `/api/runs/${runId}`),
            await call('POST', `/api/conversations/${id}/runs`, payload),
          ]) {
            assert.equal(response.statusCode, 200);
            assert.equal(response.json().status, 'completed');
            assert.equal(response.json().knowledge.state, 'unavailable');
            assert.equal(response.json().result, null);
            assert.equal(
              /select|knowledge_documents|postgres|虚构持久回答/i.test(
                response.body,
              ),
              false,
            );
          }
          assert.equal(
            (
              await pool.query(
                'SELECT version FROM conversations WHERE id=$1',
                [id],
              )
            ).rows[0].version,
            1,
          );
          assert.equal(
            (
              await pool.query(
                'SELECT invalidated_at FROM run_knowledge WHERE run_id=$1',
                [runId],
              )
            ).rows[0].invalidated_at,
            null,
          );
        } finally {
          await pool.query(
            'ALTER TABLE fixture_history_hidden_documents RENAME TO knowledge_documents',
          );
        }
        assert.equal((await state(runId)).knowledge.state, 'verified');
        assert.equal(modelInputs.length, count);
      },
    );

    await t.test(
      '已完成回答对用途/片段年龄换版及依赖支撑撤下均传播失效',
      async () => {
        for (const change of ['purpose', 'age', 'dependency']) {
          const support =
            change === 'dependency' ? data('history-support') : null;
          if (support) await sources.import(support, 0);
          const source = await seed(
            `history-${change}`,
            support
              ? {
                  dependencies: [
                    {
                      sourceId: support.sourceId,
                      version: support.version,
                      hash: manifestHash(support),
                    },
                  ],
                }
              : {},
          );
          const id = await conversation();
          const runId = await finishRun(id);
          if (support)
            await sources.withdraw(support.sourceId, 1, '虚构历史依赖撤下');
          else {
            const next = { ...structuredClone(source), version: '2.0.0' };
            if (change === 'purpose')
              next.retrievalPolicy.purposes.localRetrieval.status = 'denied';
            else
              next.retrievalPolicy.chunks[0]!.age = {
                minMonths: 24,
                maxMonths: 24,
              };
            await sources.import(next, 1);
          }
          assert.equal(
            (await state(runId)).knowledge.reason,
            'SOURCE_UNAVAILABLE',
          );
          assert.equal(
            (await call('GET', `/api/conversations/${id}`)).json().version,
            2,
          );
        }
      },
    );

    await t.test(
      '完成历史触发重置时，在途旧版本撤回；已取消状态保持',
      async () => {
        const source = await seed('history-active');
        const id = await conversation();
        await finishRun(id);
        const gate = deferred();
        handler = async function* () {
          yield { delta: '虚构旧版本正文。' };
          await gate.promise;
          yield { delta: '不得出现的迟到历史正文' };
        };
        const stream = await open(id);
        try {
          await stream.until('answer.delta');
          await sources.withdraw(source.sourceId, 1, '虚构在途上下文重置');
          const events = await assertRejected(stream, 'CONTEXT_CHANGED');
          assert.equal(
            events.filter((event) => event.type === 'answer.delta').length,
            1,
          );
        } finally {
          gate.resolve();
          stream.close();
        }
        const second = await seed('history-cancelled');
        const other = await conversation();
        await finishRun(other);
        const cancelledGate = deferred();
        handler = async function* () {
          yield { delta: '虚构待取消正文。' };
          await cancelledGate.promise;
        };
        const cancelled = await open(other);
        try {
          await cancelled.until('answer.delta');
          await call('POST', `/api/runs/${cancelled.runId}/cancel`, {});
          await sources.withdraw(second.sourceId, 1, '虚构停止后失效');
          await assertRejected(cancelled, 'USER_CANCELLED');
          assert.equal((await state(cancelled.runId)).status, 'cancelled');
        } finally {
          cancelledGate.resolve();
          cancelled.close();
        }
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
