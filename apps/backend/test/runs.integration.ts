import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { APICallError } from 'ai';
import { eq } from 'drizzle-orm';
import { runs } from '../src/db/schema.js';
import {
  isStreamEvent,
  normalizeChatInput,
  todayInShanghai,
  type BlockContent,
  type StreamEvent,
} from '@parenting/contracts';
import { createDatabase } from '../src/db/client.js';
import { readAuthConfig, readDatabaseUrl } from '../src/config.js';
import { readModelConfig } from '../src/models/config.js';
import { createAuth } from '../src/auth/auth.js';
import { buildApp } from '../src/app.js';
import type { ModelAdapter } from '../src/models/models.js';

test('T06 PostgreSQL / HTTP：迁移、幂等、额度、真实流路径和迟到隔离（模型为受控替身）', async (t) => {
  const adminUrl = readDatabaseUrl({
    DATABASE_URL: process.env.TEST_DATABASE_URL,
  });
  assert.match(new URL(adminUrl).pathname, /_test$/);
  const admin = createDatabase(adminUrl);
  const name = `parenting_t06_${randomUUID().replaceAll('-', '')}_test`;
  await admin.pool.query(`CREATE DATABASE "${name}"`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const { db, pool } = createDatabase(url.href);
  const folder = fileURLToPath(
    new URL('../src/db/migrations', import.meta.url),
  );
  const legacy = await mkdtemp(join(tmpdir(), 'parenting-t06-migration-'));
  const config = readAuthConfig({
    BETTER_AUTH_SECRET: 'fictional-t06-secret-at-least-32-characters',
  });
  // 覆盖多轮年龄用例；额度边界仍在对应子场景中单独降至 1 验证。
  const modelConfig = {
    ...readModelConfig({ MODEL_MODE: 'fixture' }),
    rpm: 120,
    tpm: 2_000_000,
  };
  const block: BlockContent = {
    type: 'context',
    text: '固定测试语义块，非真实模型建议。',
    citationIds: [],
    appliesTo: 'general',
  };
  let behavior = 'normal';
  let calls = 0;
  let started: (() => void) | undefined;
  const modelInputs: Parameters<ModelAdapter['generate']>[0][] = [];

  function lastChat() {
    const input = modelInputs.at(-1);
    assert.ok(input && typeof input !== 'string');
    return input;
  }

  const adapter: ModelAdapter = {
    async *generate(input, signal, usage) {
      modelInputs.push(structuredClone(input));
      calls++;
      started?.();
      if (behavior === 'limited')
        throw new APICallError({
          message: 'private-provider-error',
          url: 'https://example.invalid',
          requestBodyValues: {},
          statusCode: 429,
          responseBody: 'private-provider-error',
        });
      if (behavior === 'hold') {
        await delay(600);
        yield block;
        return;
      } // 故意忽略 abort，验证迟到隔离。
      if (behavior.startsWith('reasoning')) {
        yield { reasoningDelta: '受控摘要：考虑轮流、安全与陪同。🌱' };
        if (behavior === 'reasoning-hold') {
          await delay(600);
          yield { reasoningDelta: '迟到摘要' };
          return;
        }
        if (behavior === 'reasoning-invalid') {
          yield { reasoningDelta: '<script>invalid</script>' };
          return;
        }
        if (behavior === 'reasoning-too-long') {
          for (let index = 0; index < 6; index++)
            yield { reasoningDelta: '字'.repeat(2000) };
          return;
        }
        if (behavior === 'reasoning-error')
          throw new Error('private-provider-error');
        yield { delta: '家长陪同轮流传纸团。' };
        await usage({ inputTokens: 11, outputTokens: 22 });
        return;
      }
      if (behavior === 'delta' || behavior === 'delta-invalid') {
        yield { delta: '先轮流' };
        await delay(30, undefined, { signal });
        yield { delta: '玩。🌱' };
        if (behavior === 'delta-invalid')
          yield { delta: '<script>invalid</script>' };
        return;
      }
      yield block;
      await delay(behavior === 'background' ? 650 : 100, undefined, { signal });
      if (behavior === 'error') throw new Error('private-provider-error');
      yield {
        ...block,
        text: behavior === 'duplicate' ? block.text : '第二个固定测试块。',
      };
      if (behavior === 'invalid')
        yield { ...block, text: '<script>private-provider-error</script>' };
      await usage({ inputTokens: 11, outputTokens: 22 });
    },
  };
  const app = buildApp(
    {},
    {
      db,
      auth: createAuth(db, config),
      config,
      models: { config: modelConfig, adapter },
    },
  );
  t.after(async () => {
    await app.close();
    await pool.end();
    await admin.pool.query(`DROP DATABASE "${name}"`);
    await admin.pool.end();
    await rm(legacy, { recursive: true, force: true });
  });
  const legacyId = randomUUID();
  await t.test('旧库升级保留已有会话；重复迁移不重复建表', async () => {
    await mkdir(join(legacy, 'meta'));
    const journal = JSON.parse(
      await readFile(join(folder, 'meta/_journal.json'), 'utf8'),
    );
    journal.entries = journal.entries.slice(0, -1);
    await writeFile(
      join(legacy, 'meta/_journal.json'),
      JSON.stringify(journal),
    );
    for (const entry of journal.entries)
      await writeFile(
        join(legacy, `${entry.tag}.sql`),
        await readFile(join(folder, `${entry.tag}.sql`)),
      );
    await migrate(db, { migrationsFolder: legacy });
    const owner = randomUUID();
    await pool.query('INSERT INTO "user" (id,name,email) VALUES ($1,$2,$3)', [
      owner,
      '旧虚构账号',
      'legacy-t06@example.invalid',
    ]);
    await pool.query(
      'INSERT INTO conversations (id,owner_id,subject_name,question,operation_id,request_hash) VALUES ($1,$2,$3,$4,$5,$6)',
      [legacyId, owner, '临时对象', '旧虚构问题', randomUUID(), 'fixture-hash'],
    );
    await migrate(db, { migrationsFolder: folder });
    await migrate(db, { migrationsFolder: folder });
    assert.equal(
      (
        await pool.query(
          'SELECT summary_revision FROM conversations WHERE id=$1',
          [legacyId],
        )
      ).rows[0].summary_revision,
      1,
    );
    assert.equal(
      (await pool.query('SELECT count(*) FROM conversation_summaries')).rows[0]
        .count,
      '0',
    );
    assert.equal(
      (
        await pool.query('SELECT question FROM conversations WHERE id=$1', [
          legacyId,
        ])
      ).rows[0].question,
      '旧虚构问题',
    );
    assert.equal(
      (await pool.query('SELECT count(*) FROM runs')).rows[0].count,
      '0',
    );
  });
  const headers = {
    origin: config.baseURL,
    'content-type': 'application/json',
    'x-csrf-protection': '1',
  };
  let address = 40;

  async function identity() {
    const payload = {
      email: `t06-${randomUUID()}@example.invalid`,
      password: 'Fictional-password-2026',
      name: '虚构家长',
    };
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers,
      payload,
      remoteAddress: `192.0.2.${address++}`,
    });
    assert.equal(signup.statusCode, 200, signup.body);
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers,
      payload,
      remoteAddress: `192.0.2.${address++}`,
    });
    assert.equal(login.statusCode, 200, login.body);
    const cookies = login.headers['set-cookie'];
    return {
      cookie: (Array.isArray(cookies) ? cookies : [cookies])
        .map((value) => String(value).split(';')[0])
        .join('; '),
      userId: login.json().user.id as string,
    };
  }

  const a = await identity();
  const b = await identity();

  const call = (
    method: 'GET' | 'POST' | 'PATCH',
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

  async function conversation(childId?: string) {
    const response = await call('POST', '/api/conversations', {
      operationId: randomUUID(),
      question: '本地私有正文不应出站',
      ...(childId
        ? { kind: 'child', childId, childVersion: 1 }
        : { kind: 'temporary', age: null }),
    });
    assert.equal(response.statusCode, 201, response.body);
    return response.json().id as string;
  }

  const body = () => ({
    operationId: randomUUID(),
    expectedVersion: 1,
    scenario: 'play',
  });

  function events(text: string) {
    return text
      .split('\n\n')
      .filter(Boolean)
      .map((frame) => {
        const event: unknown = JSON.parse(
          frame
            .split('\n')
            .find((line) => line.startsWith('data: '))!
            .slice(6),
        );
        assert.ok(isStreamEvent(event));
        return event;
      });
  }

  t.afterEach(async () => {
    await pool.query(
      "UPDATE runs SET status='cancelled',reason='INTERRUPTED' WHERE status IN ('running','streaming','validating')",
    );
    behavior = 'normal';
    started = undefined;
    modelConfig.mode = 'fixture';
    modelConfig.timeoutMs = 90000;
  });
  await t.test(
    '完整 SSE、持久结果、用量；查询不会重放模型；相同操作幂等',
    async () => {
      const id = await conversation();
      const input = body();
      const before = calls;
      const result = await call('POST', `/api/conversations/${id}/runs`, input);
      assert.equal(result.statusCode, 200, result.body);
      assert.match(String(result.headers['content-type']), /event-stream/);
      const stream = events(result.body);
      assert.equal(
        stream.filter((event) => event.type === 'answer.block').length,
        2,
      );
      assert.equal(stream.at(-1)!.type, 'run.ended');
      const runId = stream[0]!.runId;
      for (let count = 0; count < 2; count++)
        assert.equal(
          (await call('GET', `/api/runs/${runId}`)).json().status,
          'completed',
        );
      const retry = await call('POST', `/api/conversations/${id}/runs`, input);
      assert.equal(retry.json().id, runId);
      assert.equal(calls, before + 1);
      assert.equal(retry.json().result.saveAllowed, false);
      assert.equal(
        (
          await call('POST', `/api/conversations/${id}/runs`, {
            ...input,
            scenario: 'routine',
          })
        ).statusCode,
        409,
      );
      const usage = (
        await pool.query(
          'SELECT input_tokens,output_tokens FROM runs WHERE id=$1',
          [runId],
        )
      ).rows[0];
      assert.deepEqual(usage, { input_tokens: 11, output_tokens: 22 });
    },
  );
  await t.test(
    '跨账号 / 未登录 / CSRF / 旧版本 / 非白名单拒绝，接口不暴露密钥',
    async () => {
      const id = await conversation();
      assert.equal(
        (await call('POST', `/api/conversations/${id}/runs`, body(), b.cookie))
          .statusCode,
        404,
      );
      assert.equal(
        (
          await call(
            'GET',
            `/api/conversations/${id}/runs/latest`,
            undefined,
            b.cookie,
          )
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await call('POST', `/api/conversations/${id}/runs`, {
            ...body(),
            expectedVersion: 2,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await call('POST', `/api/conversations/${id}/runs`, {
            ...body(),
            scenario: 'custom',
            prompt: 'private',
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (await call('POST', `/api/conversations/${id}/runs`, body(), ''))
          .statusCode,
        401,
      );
      const csrf = await app.inject({
        method: 'POST',
        url: `/api/conversations/${id}/runs`,
        headers: { cookie: a.cookie, origin: config.baseURL },
        payload: body(),
      });
      assert.equal(csrf.statusCode, 403);
      const info = (await call('GET', '/api/model-config')).json();
      assert.deepEqual(Object.keys(info).sort(), [
        'mode',
        'model',
        'scenarios',
      ]);
      const response = await call(
        'POST',
        `/api/conversations/${id}/runs`,
        body(),
      );
      const runId = events(response.body)[0]!.runId;
      for (const method of ['GET', 'POST'] as const) {
        const suffix = method === 'POST' ? '/cancel' : '';
        const other = await call(
          method,
          `/api/runs/${runId}${suffix}`,
          method === 'POST' ? {} : undefined,
          b.cookie,
        );
        const missing = await call(
          method,
          `/api/runs/${randomUUID()}${suffix}`,
          method === 'POST' ? {} : undefined,
          b.cookie,
        );
        assert.equal(other.statusCode, 404);
        assert.equal(other.body, missing.body);
      }
    },
  );
  await t.test(
    '并发重复只生成一次；同会话不同操作冲突；项目并发额度生效',
    async () => {
      behavior = 'hold';
      const id = await conversation();
      const other = await conversation();
      const input = body();
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      const before = calls;
      const pending = call('POST', `/api/conversations/${id}/runs`, input);
      await ready;
      started = undefined;
      const retry = await call('POST', `/api/conversations/${id}/runs`, input);
      assert.equal(retry.json().status, 'running');
      assert.equal(
        (await call('POST', `/api/conversations/${id}/runs`, body()))
          .statusCode,
        409,
      );
      assert.equal(
        (await call('POST', `/api/conversations/${other}/runs`, body()))
          .statusCode,
        429,
      );
      await pending;
      assert.equal(calls, before + 1);
      behavior = 'normal';
    },
  );
  await t.test(
    'RPM / TPM / RPD 准入原子失败；不产生 run 或部分桶扣减',
    async (quotaTest) => {
      // 本场景不依赖上一测试恰好仍处于同一分钟；失败也恢复限额。
      quotaTest.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      try {
        const warm = await conversation();
        assert.equal(
          (await call('POST', `/api/conversations/${warm}/runs`, body()))
            .statusCode,
          200,
        );
        for (const field of ['rpm', 'tpm', 'rpd'] as const) {
          const id = await conversation();
          const saved = modelConfig[field];
          try {
            modelConfig[field] = 1;
            const before = (
              await pool.query(
                'SELECT coalesce(sum(reserved),0)::int AS total FROM model_quota_buckets',
              )
            ).rows[0].total;
            const count = calls;
            assert.equal(
              (await call('POST', `/api/conversations/${id}/runs`, body()))
                .statusCode,
              429,
            );
            assert.equal(calls, count);
            assert.equal(
              (
                await pool.query(
                  'SELECT coalesce(sum(reserved),0)::int AS total FROM model_quota_buckets',
                )
              ).rows[0].total,
              before,
            );
          } finally {
            modelConfig[field] = saved;
          }
        }
      } finally {
        quotaTest.mock.timers.reset();
      }
    },
  );
  await t.test(
    '上游 429、半途失败、非法块、全文重复均结束并撤回，不泄露原始异常',
    async () => {
      for (const kind of ['limited', 'error', 'invalid', 'duplicate']) {
        behavior = kind;
        const id = await conversation();
        const response = await call(
          'POST',
          `/api/conversations/${id}/runs`,
          body(),
        );
        assert.equal(response.statusCode, 200);
        assert.ok(!response.body.includes('private-provider-error'));
        const stream = events(response.body);
        const ended = stream.at(-1)!;
        assert.equal(ended.type, 'run.ended');
        if (ended.type === 'run.ended')
          assert.equal(
            ended.status,
            kind === 'limited'
              ? 'limited'
              : kind === 'error'
                ? 'failed'
                : 'rejected',
          );
        assert.equal(
          stream.some((event) => event.type === 'answer.final'),
          false,
        );
        if (kind !== 'limited')
          assert.ok(stream.some((event) => event.type === 'answer.retract'));
        assert.equal(
          (await call('GET', `/api/runs/${stream[0]!.runId}`)).json().result,
          null,
        );
      }
      behavior = 'normal';
    },
  );
  await t.test(
    '数据库先取消，重复取消安全，忽略 abort 的迟到结果无效，预留不返还',
    async () => {
      behavior = 'hold';
      const id = await conversation();
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      const pending = call('POST', `/api/conversations/${id}/runs`, body());
      await ready;
      started = undefined;
      const runId = (
        await call('GET', `/api/conversations/${id}/runs/latest`)
      ).json().id;
      const quota = (
        await pool.query(
          'SELECT sum(reserved) AS total FROM model_quota_buckets',
        )
      ).rows[0].total;
      for (let count = 0; count < 2; count++) {
        const run = (
          await call('POST', `/api/runs/${runId}/cancel`, {})
        ).json();
        assert.equal(run.status, 'cancelled');
        assert.equal(run.reason, 'USER_CANCELLED');
      }
      const stream = events((await pending).body);
      assert.equal(
        stream.some(
          (event) =>
            event.type === 'answer.block' || event.type === 'answer.final',
        ),
        false,
      );
      await delay(650);
      const run = (await call('GET', `/api/runs/${runId}`)).json();
      assert.equal(run.status, 'cancelled');
      assert.equal(run.reason, 'USER_CANCELLED');
      assert.equal(run.result, null);
      assert.equal(
        (
          await pool.query(
            'SELECT sum(reserved) AS total FROM model_quota_buckets',
          )
        ).rows[0].total,
        quota,
      );
      behavior = 'normal';
    },
  );
  await t.test(
    '会话或档案变化后旧 run 撤回，完成结果也不能继续冒充有效',
    async () => {
      for (const target of ['conversation', 'profile']) {
        const age = { kind: 'birthDate', birthDate: todayInShanghai() };
        const child = await call('POST', '/api/children', {
          operationId: randomUUID(),
          displayName: '虚构孩子',
          age,
        });
        assert.equal(child.statusCode, 201, child.body);
        const id = await conversation(child.json().id);
        behavior = 'hold';
        const ready = new Promise<void>((resolve) => {
          started = resolve;
        });
        const pending = call('POST', `/api/conversations/${id}/runs`, body());
        await ready;
        started = undefined;
        const updated =
          target === 'conversation'
            ? (await pool.query(
                'UPDATE conversations SET version=version+1 WHERE id=$1',
                [id],
              ),
              { statusCode: 200, body: '' })
            : await call('PATCH', `/api/children/${child.json().id}`, {
                expectedVersion: 1,
                displayName: '纠正后',
                age,
              });
        assert.equal(updated.statusCode, 200, updated.body);
        const stream = events((await pending).body);
        const ended = stream.at(-1)!;
        assert.ok(
          ended.type === 'run.ended' && ended.reason === 'CONTEXT_CHANGED',
          JSON.stringify({ target, ended }),
        );
        assert.equal(
          stream.some((event) => event.type === 'answer.final'),
          false,
        );
      }
      behavior = 'normal';
      const id = await conversation();
      const result = await call(
        'POST',
        `/api/conversations/${id}/runs`,
        body(),
      );
      const runId = events(result.body)[0]!.runId;
      await pool.query(
        'UPDATE conversations SET version=version+1 WHERE id=$1',
        [id],
      );
      const changed = (await call('GET', `/api/runs/${runId}`)).json();
      assert.equal(changed.status, 'completed');
      assert.ok(
        changed.result,
        '已完成消息保留供回看，旧版本只排除出模型上下文',
      );
    },
  );
  await t.test('过期 run 查询转为中断；默认模型关闭明确拒绝', async () => {
    const id = await conversation();
    const originalTimeout = modelConfig.timeoutMs;
    modelConfig.timeoutMs = 30;
    behavior = 'hold';
    const result = events(
      (await call('POST', `/api/conversations/${id}/runs`, body())).body,
    );
    const ended = result.at(-1)!;
    assert.ok(ended.type === 'run.ended' && ended.reason === 'TIMEOUT');
    const runId = result[0]!.runId;
    // 独立构造过期孤立运行，避免复活原run后与原流的迟到断线收尾竞争。
    const [previous] = await db.select().from(runs).where(eq(runs.id, runId));
    assert.ok(previous);
    const expiredId = randomUUID();
    await db.insert(runs).values({
      ...previous,
      id: expiredId,
      operationId: randomUUID(),
      status: 'running',
      reason: null,
      result: null,
      deadline: new Date(Date.now() - 60000),
    });
    const expired = (await call('GET', `/api/runs/${expiredId}`)).json();
    assert.equal(expired.status, 'failed');
    assert.equal(expired.reason, 'TIMEOUT');
    modelConfig.timeoutMs = originalTimeout;
    behavior = 'normal';
    modelConfig.mode = 'disabled';
    assert.equal(
      (await call('POST', `/api/conversations/${id}/runs`, body())).statusCode,
      503,
    );
    modelConfig.mode = 'fixture';
  });
  const base = await app.listen({ host: '127.0.0.1', port: 0 });
  await t.test(
    '真实消息、两轮角色顺序、分页回看与幂等；失败、旧版本、历史起点隔离',
    async () => {
      const id = await conversation();
      const first = {
        operationId: randomUUID(),
        expectedVersion: 1,
        message: '在家可以和18个月的宝宝玩什么？',
      };
      const firstResponse = await call(
        'POST',
        `/api/conversations/${id}/runs`,
        first,
      );
      assert.equal(firstResponse.statusCode, 200, firstResponse.body);
      assert.deepEqual(lastChat(), {
        ageMonths: null,
        messages: [
          { role: 'user', content: normalizeChatInput(first.message) },
        ],
      });
      const beforeRetry = calls;
      const legacyHash = createHash('sha256')
        .update(
          JSON.stringify([
            id,
            first.expectedVersion,
            normalizeChatInput(first.message),
          ]),
        )
        .digest('hex');
      await pool.query(
        'UPDATE runs SET request_hash=$1 WHERE operation_id=$2 AND owner_id=$3',
        [legacyHash, first.operationId, a.userId],
      );
      const retry = await call('POST', `/api/conversations/${id}/runs`, {
        ...first,
        message: `  ${first.message}  `,
      });
      assert.equal(retry.json().status, 'completed');
      assert.equal(calls, beforeRetry);
      const follow = {
        operationId: randomUUID(),
        expectedVersion: 1,
        message: '不用积木，可以换其他材料吗？',
      };
      await call('POST', `/api/conversations/${id}/runs`, follow);
      const input = lastChat().messages;
      assert.deepEqual(
        input.map((message) => message.role),
        ['user', 'assistant', 'user'],
      );
      assert.equal(input[0]!.content, normalizeChatInput(first.message));
      assert.equal(input[2]!.content, normalizeChatInput(follow.message));
      assert.ok(!JSON.stringify(input).includes('本地私有正文不应出站'));
      const history = await call(
        'GET',
        `/api/conversations/${id}/messages?limit=1`,
      );
      assert.equal(history.json().hasMore, true);
      assert.equal(
        history.json().items[0].inputText,
        normalizeChatInput(follow.message),
      );
      assert.equal(
        (
          await call(
            'GET',
            `/api/conversations/${id}/messages?limit=1&offset=1`,
          )
        ).json().items[0].inputText,
        normalizeChatInput(first.message),
      );
      assert.equal(
        (
          await call(
            'GET',
            `/api/conversations/${id}/messages`,
            undefined,
            b.cookie,
          )
        ).statusCode,
        404,
      );
      const count = calls;
      for (const message of ['联系 test@example.invalid', '我家孩子发烧了'])
        assert.equal(
          (
            await call('POST', `/api/conversations/${id}/runs`, {
              ...first,
              operationId: randomUUID(),
              message,
            })
          ).statusCode,
          200,
        );
      assert.equal(calls, count + 2);
      assert.ok(
        lastChat().messages.some(
          (message) => message.content === '联系 test@example.invalid',
        ),
        '用户显式发送的真实表达可进入后续历史',
      );
      for (const message of [' ', '字'.repeat(1001)])
        assert.equal(
          (
            await call('POST', `/api/conversations/${id}/runs`, {
              ...first,
              operationId: randomUUID(),
              message,
            })
          ).statusCode,
          400,
        );
      assert.equal(calls, count + 2);
      behavior = 'limited';
      const failedMessage = '这一轮应当失败并排除';
      await call('POST', `/api/conversations/${id}/runs`, {
        ...first,
        operationId: randomUUID(),
        message: failedMessage,
      });
      behavior = 'normal';
      await call('POST', `/api/conversations/${id}/runs`, {
        ...first,
        operationId: randomUUID(),
        message: '再说一个一般方法。',
      });
      assert.ok(!JSON.stringify(modelInputs.at(-1)).includes(failedMessage));
      const changed = await call('PATCH', `/api/conversations/${id}`, {
        expectedVersion: 1,
        age: null,
      });
      assert.equal(changed.statusCode, 409);
      await pool.query(
        'UPDATE conversations SET version=version+1 WHERE id=$1',
        [id],
      ); // 模拟 D09 版本重置，业务页面不能修改背景。
      const newInput = '新的背景，从简单游戏开始。';
      await call('POST', `/api/conversations/${id}/runs`, {
        ...first,
        operationId: randomUUID(),
        expectedVersion: 2,
        message: newInput,
      });
      assert.deepEqual(lastChat().messages, [
        { role: 'user', content: normalizeChatInput(newInput) },
      ]);
      const oldHistory = (
        await call('GET', `/api/conversations/${id}/messages`)
      ).json();
      assert.ok(
        oldHistory.items.some(
          (turn: { conversationVersion: number; result: unknown }) =>
            turn.conversationVersion === 1 && turn.result,
        ),
      );
      await pool.query(
        'UPDATE conversations SET history_start_at=now() WHERE id=$1',
        [id],
      );
      const resetInput = '重置后只聊这一条通用问题。';
      await call('POST', `/api/conversations/${id}/runs`, {
        ...first,
        operationId: randomUUID(),
        expectedVersion: 2,
        message: resetInput,
      });
      assert.deepEqual(lastChat().messages, [
        { role: 'user', content: normalizeChatInput(resetInput) },
      ]);
      await pool.query(
        "UPDATE runs SET mode='google' WHERE conversation_id=$1 AND input_text=$2",
        [id, normalizeChatInput(resetInput)],
      );
      for (let index = 0; index < 8; index++) {
        const response = await call('POST', `/api/conversations/${id}/runs`, {
          ...first,
          operationId: randomUUID(),
          expectedVersion: 2,
          message: `窗口通用问题${index}`,
        });
        assert.equal(response.statusCode, 200, response.body);
        if (index === 0)
          assert.deepEqual(
            lastChat().messages,
            [{ role: 'user', content: '窗口通用问题0' }],
            '替身与真实模式不混用历史',
          );
      }
      assert.equal(
        lastChat().messages.length,
        13,
        '上下文最多最近六个完整轮次加本轮消息',
      );
      assert.ok(!JSON.stringify(modelInputs.at(-1)).includes('窗口通用问题0'));
    },
  );
  await t.test(
    '真实文字增量最终落库、非法累计文本撤回；固定聊天背景不跟随档案编辑',
    async () => {
      behavior = 'delta';
      const age = { kind: 'birthDate', birthDate: todayInShanghai() };
      const child = (
        await call('POST', '/api/children', {
          operationId: randomUUID(),
          displayName: '虚构背景',
          age,
        })
      ).json();
      const id = await conversation(child.id);
      const payload = {
        operationId: randomUUID(),
        expectedVersion: 1,
        message: '通用轮流游戏',
      };
      const result = events(
        (await call('POST', `/api/conversations/${id}/runs`, payload)).body,
      );
      assert.equal(
        result.filter((event) => event.type === 'answer.delta').length,
        2,
      );
      const final = result.find((event) => event.type === 'answer.final');
      assert.ok(final?.type === 'answer.final');
      assert.equal(final.result.answerType, 'prototype');
      if (final.result.answerType !== 'prototype') assert.fail('预期生成结果');
      assert.equal(final.result.text, '先轮流玩。🌱');
      assert.equal(
        (
          await call('PATCH', `/api/conversations/${id}`, {
            expectedVersion: 1,
            age: null,
          })
        ).statusCode,
        409,
      );
      await call('PATCH', `/api/children/${child.id}`, {
        expectedVersion: 1,
        displayName: '长期新昵称',
        age,
      });
      await call('POST', `/api/conversations/${id}/runs`, {
        ...payload,
        operationId: randomUUID(),
        message: '还有吗',
      });
      assert.equal(
        lastChat().messages.length,
        3,
        '长期档案编辑不切断固定背景下的当前聊天',
      );
      behavior = 'delta-invalid';
      const invalid = events(
        (
          await call('POST', `/api/conversations/${id}/runs`, {
            ...payload,
            operationId: randomUUID(),
          })
        ).body,
      );
      assert.ok(invalid.some((event) => event.type === 'answer.delta'));
      assert.ok(invalid.some((event) => event.type === 'answer.retract'));
      assert.equal(
        invalid.some((event) => event.type === 'answer.final'),
        false,
      );
    },
  );
  await t.test(
    '匿名月龄覆盖首轮、追问、编辑及窗口截断；档案、其他会话和其他账号不覆盖',
    async () => {
      const age = { kind: 'manual', months: 51, observedOn: todayInShanghai() };
      const childResponse = await call('POST', '/api/children', {
        operationId: randomUUID(),
        displayName: '本地私有昵称',
        age,
      });
      assert.equal(childResponse.statusCode, 201, childResponse.body);
      const child = childResponse.json();
      const id = await conversation(child.id);

      const payload = (message: string) => ({
        operationId: randomUUID(),
        expectedVersion: 1,
        message,
      });

      const first = events(
        (
          await call(
            'POST',
            `/api/conversations/${id}/runs`,
            payload('通用户外穿衣问题'),
          )
        ).body,
      )[0]!.runId;
      assert.deepEqual(lastChat(), {
        ageMonths: 51,
        messages: [{ role: 'user', content: '通用户外穿衣问题' }],
      });
      const update = await call('PATCH', `/api/children/${child.id}`, {
        expectedVersion: 1,
        displayName: '修改后的私有昵称',
        age: { ...age, months: 6 },
      });
      assert.equal(update.statusCode, 200, update.body);
      const second = events(
        (
          await call(
            'POST',
            `/api/conversations/${id}/runs`,
            payload('户外停留比较久'),
          )
        ).body,
      )[0]!.runId;
      assert.equal(lastChat().ageMonths, 51);
      assert.deepEqual(
        lastChat().messages.map((message) => message.role),
        ['user', 'assistant', 'user'],
      );
      const edit = await call('POST', `/api/conversations/${id}/runs`, {
        ...payload('修改后的户外问题'),
        replacesRunId: first,
        expectedHeadId: second,
      });
      assert.equal(edit.statusCode, 200, edit.body);
      assert.deepEqual(lastChat(), {
        ageMonths: 51,
        messages: [{ role: 'user', content: '修改后的户外问题' }],
      });
      for (let index = 0; index < 7; index++) {
        const result = await call(
          'POST',
          `/api/conversations/${id}/runs`,
          payload(`继续适龄讨论${index}`),
        );
        assert.equal(result.statusCode, 200, result.body);
        assert.equal(lastChat().ageMonths, 51);
      }
      assert.equal(lastChat().messages.length, 13);
      assert.ok(
        !JSON.stringify(lastChat()).includes('修改后的户外问题'),
        '首轮被历史窗口截断后月龄仍保留',
      );
      for (const privateValue of [
        child.id,
        id,
        a.userId,
        age.observedOn,
        '本地私有昵称',
        '修改后的私有昵称',
        '本地私有正文不应出站',
      ])
        assert.ok(!JSON.stringify(lastChat()).includes(privateValue));
      const before = calls;
      assert.equal(
        (
          await call(
            'POST',
            `/api/conversations/${id}/runs`,
            payload('另一账号越权问题'),
            b.cookie,
          )
        ).statusCode,
        404,
      );
      assert.equal(calls, before);
      const other = await call('POST', '/api/conversations', {
        kind: 'child',
        childId: child.id,
        childVersion: 2,
        question: '另一会话本地正文',
        operationId: randomUUID(),
      });
      assert.equal(other.statusCode, 201, other.body);
      await call(
        'POST',
        `/api/conversations/${other.json().id}/runs`,
        payload('婴儿阶段通用问题'),
      );
      assert.deepEqual(lastChat(), {
        ageMonths: 6,
        messages: [{ role: 'user', content: '婴儿阶段通用问题' }],
      });
      await call(
        'POST',
        `/api/conversations/${id}/runs`,
        payload('回到原会话'),
      );
      assert.equal(lastChat().ageMonths, 51);
      assert.ok(!JSON.stringify(lastChat()).includes('婴儿阶段通用问题'));
      const unknown = await conversation();
      await call(
        'POST',
        `/api/conversations/${unknown}/runs`,
        payload('年龄未知的通用问题'),
      );
      assert.deepEqual(lastChat(), {
        ageMonths: null,
        messages: [{ role: 'user', content: '年龄未知的通用问题' }],
      });
    },
  );
  await t.test(
    '生日只转为会话建立日的完整月龄，覆盖上海跨日、闰日、零月及旧会话继续',
    async () => {
      const payload = (message: string) => ({
        operationId: randomUUID(),
        expectedVersion: 1,
        message,
      });

      const created = await call('POST', '/api/conversations', {
        kind: 'temporary',
        age: { kind: 'birthDate', birthDate: '2024-01-31' },
        question: '本地生日背景问题',
        operationId: randomUUID(),
      });
      assert.equal(created.statusCode, 201, created.body);
      const id = created.json().id;
      // 上海 2024-02-29，UTC 仍为 28 日；闰月末恰好满 1 个月。
      await pool.query('UPDATE conversations SET created_at=$1 WHERE id=$2', [
        '2024-02-28T16:30:00Z',
        id,
      ]);
      await call(
        'POST',
        `/api/conversations/${id}/runs`,
        payload('通用月末问题'),
      );
      assert.equal(lastChat().ageMonths, 1);
      assert.ok(!JSON.stringify(lastChat()).includes('2024-01-31'));
      await call(
        'POST',
        `/api/conversations/${id}/runs`,
        payload('隔月回看后继续'),
      );
      assert.equal(lastChat().ageMonths, 1, '旧会话不按今天重新增长年龄');
      const zero = await call('POST', '/api/conversations', {
        kind: 'temporary',
        age: { kind: 'birthDate', birthDate: todayInShanghai() },
        question: '零月背景',
        operationId: randomUUID(),
      });
      assert.equal(zero.statusCode, 201, zero.body);
      await call(
        'POST',
        `/api/conversations/${zero.json().id}/runs`,
        payload('零月通用问题'),
      );
      assert.equal(lastChat().ageMonths, 0);
    },
  );
  await t.test(
    '编辑从目标重生：原后续留旧版，当前历史与上下文排除；并发冲突、归属、准入与幂等',
    async () => {
      const id = await conversation();

      const payload = (message: string) => ({
        operationId: randomUUID(),
        expectedVersion: 1,
        message,
      });

      const first = events(
        (
          await call(
            'POST',
            `/api/conversations/${id}/runs`,
            payload('第一轮通用问题'),
          )
        ).body,
      )[0]!.runId;
      const second = events(
        (
          await call(
            'POST',
            `/api/conversations/${id}/runs`,
            payload('第二轮待编辑'),
          )
        ).body,
      )[0]!.runId;
      const third = events(
        (
          await call(
            'POST',
            `/api/conversations/${id}/runs`,
            payload('第三轮旧追问'),
          )
        ).body,
      )[0]!.runId;
      const edit = {
        ...payload('第二轮已经修改'),
        replacesRunId: second,
        expectedHeadId: third,
      };
      assert.equal(
        (await call('POST', `/api/conversations/${id}/runs`, edit, b.cookie))
          .statusCode,
        404,
      );
      assert.equal(
        (
          await call('POST', `/api/conversations/${id}/runs`, {
            ...edit,
            expectedHeadId: first,
          })
        ).statusCode,
        409,
      );
      modelConfig.mode = 'disabled';
      assert.equal(
        (await call('POST', `/api/conversations/${id}/runs`, edit)).statusCode,
        503,
      );
      assert.equal(
        (await call('GET', `/api/conversations/${id}/messages`)).json().items
          .length,
        3,
        '准入失败不能隐藏原分支',
      );
      modelConfig.mode = 'fixture';
      const before = calls;
      const result = events(
        (await call('POST', `/api/conversations/${id}/runs`, edit)).body,
      );
      const newId = result[0]!.runId;
      assert.equal(
        (await call('POST', `/api/conversations/${id}/runs`, edit)).json().id,
        newId,
      );
      assert.equal(calls, before + 1);
      assert.deepEqual(
        (await call('GET', `/api/conversations/${id}/messages`))
          .json()
          .items.map((turn: { id: string }) => turn.id),
        [newId, first],
      );
      const old = (
        await call('GET', `/api/conversations/${id}/messages/versions?limit=1`)
      ).json();
      assert.equal(old.hasMore, true);
      assert.equal(old.items[0].id, third);
      assert.equal(
        (
          await call(
            'GET',
            `/api/conversations/${id}/messages/versions`,
            undefined,
            b.cookie,
          )
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await call('POST', `/api/conversations/${id}/runs`, {
            ...edit,
            operationId: randomUUID(),
            expectedHeadId: newId,
          })
        ).statusCode,
        409,
      );
      const context = JSON.stringify(modelInputs.at(-1));
      assert.ok(context.includes('第一轮通用问题'));
      assert.ok(context.includes('第二轮已经修改'));
      assert.ok(!context.includes('第二轮待编辑'));
      assert.ok(!context.includes('第三轮旧追问'));
    },
  );
  await t.test(
    '摘要独立发布、成功保存及历史恢复；幂等不重调，跨账号拒绝且后续上下文不含摘要',
    async () => {
      behavior = 'reasoning';
      const id = await conversation();
      const before = calls;
      const payload = {
        operationId: randomUUID(),
        expectedVersion: 1,
        message: '通用轮流游戏',
      };
      const stream = events(
        (await call('POST', `/api/conversations/${id}/runs`, payload)).body,
      );
      assert.equal(
        stream.filter((event) => event.type === 'reasoning.delta').length,
        1,
      );
      const final = stream.find((event) => event.type === 'answer.final');
      assert.ok(final?.type === 'answer.final');
      assert.equal(final.result.answerType, 'prototype');
      if (final.result.answerType !== 'prototype') assert.fail('预期生成结果');
      assert.equal(
        final.result.reasoning,
        '受控摘要：考虑轮流、安全与陪同。🌱',
      );
      assert.equal(final.result.text, '家长陪同轮流传纸团。');
      const retried = (
        await call('POST', `/api/conversations/${id}/runs`, payload)
      ).json();
      assert.equal(retried.result.reasoning, final.result.reasoning);
      assert.equal(calls, before + 1);
      assert.equal(
        (await call('GET', `/api/conversations/${id}/messages`)).json().items[0]
          .result.reasoning,
        final.result.reasoning,
      );
      assert.equal(
        (await call('GET', `/api/runs/${retried.id}`, undefined, b.cookie))
          .statusCode,
        404,
      );
      await call('POST', `/api/conversations/${id}/runs`, {
        ...payload,
        operationId: randomUUID(),
        message: '还有其他游戏吗？',
      });
      const context = JSON.stringify(modelInputs.at(-1));
      assert.ok(context.includes(final.result.text));
      assert.ok(!context.includes('受控摘要'));
    },
  );
  await t.test(
    '摘要检查、上游失败及累计越界均撤回，不产生摘要最终结果',
    async () => {
      const id = await conversation();
      for (const variant of [
        'reasoning-invalid',
        'reasoning-error',
        'reasoning-too-long',
      ]) {
        behavior = variant;
        const stream = events(
          (
            await call('POST', `/api/conversations/${id}/runs`, {
              operationId: randomUUID(),
              expectedVersion: 1,
              message: '通用失败验证',
            })
          ).body,
        );
        assert.ok(stream.some((event) => event.type === 'reasoning.delta'));
        assert.ok(stream.some((event) => event.type === 'answer.retract'));
        assert.equal(
          stream.some((event) => event.type === 'answer.final'),
          false,
        );
        assert.equal(
          (await call('GET', `/api/runs/${stream[0]!.runId}`)).json().result,
          null,
        );
      }
    },
  );
  await t.test(
    '思考中停止：撤回临时摘要，忽略不响应 abort 的迟到摘要',
    async () => {
      behavior = 'reasoning-hold';
      const id = await conversation();
      const response = await fetch(`${base}/api/conversations/${id}/runs`, {
        method: 'POST',
        headers: { ...headers, cookie: a.cookie },
        body: JSON.stringify({
          operationId: randomUUID(),
          expectedVersion: 1,
          message: '通用停止验证',
        }),
      });
      const reader = response.body!.getReader();
      let received = '';
      while (!received.includes('event: reasoning.delta')) {
        const part = await reader.read();
        assert.equal(part.done, false);
        received += new TextDecoder().decode(part.value);
      }
      const runId = events(received)[0]!.runId;
      assert.equal(
        (await call('POST', `/api/runs/${runId}/cancel`, {})).json().status,
        'cancelled',
      );
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        received += new TextDecoder().decode(part.value);
      }
      const stream = events(received);
      assert.ok(stream.some((event) => event.type === 'answer.retract'));
      assert.equal(
        stream.filter((event) => event.type === 'reasoning.delta').length,
        1,
      );
      assert.equal(
        stream.some((event) => event.type === 'answer.final'),
        false,
      );
      assert.equal(
        (await call('GET', `/api/runs/${runId}`)).json().result,
        null,
      );
    },
  );
  await t.test(
    '后台生成断开后重放并继续，隔离账号且只调用一次模型',
    async () => {
      behavior = 'background';
      const id = await conversation();
      const before = calls;
      const request = {
        method: 'POST' as const,
        url: `/api/conversations/${id}/runs`,
        headers: { ...headers, cookie: a.cookie, prefer: 'respond-async' },
        payload: body(),
      };
      const admission = await app.inject(request);
      assert.equal(admission.statusCode, 202, admission.body);
      const runId = admission.json().id;
      const url = `/api/runs/${runId}/events`;
      const response = await fetch(base + url, {
        headers: { cookie: a.cookie },
      });
      const reader = response.body!.getReader();
      let received = '';
      while (!received.includes('event: answer.block')) {
        const part = await reader.read();
        assert.equal(part.done, false, received);
        received += new TextDecoder().decode(part.value);
      }
      await reader.cancel();
      assert.equal(
        (await call('GET', url, undefined, b.cookie)).statusCode,
        404,
      );
      assert.equal((await app.inject(request)).json().id, runId);
      const replay = events((await call('GET', url)).body);
      assert.equal(replay[0]?.type, 'run.started');
      assert.equal(replay.filter((e) => e.type === 'answer.block').length, 2);
      assert.equal(replay.at(-1)?.type, 'run.ended');
      assert.equal((await call('GET', url)).json().status, 'completed');
      assert.equal(calls, before + 1);
      const path = `/api/runs/${runId}/status`;
      assert.deepEqual((await call('GET', path)).json(), {
        conversationId: id,
        status: 'completed',
        reason: 'OK',
      });
      assert.equal(
        (await call('GET', path, undefined, b.cookie)).statusCode,
        404,
      );
    },
  );
  await t.test('后台生成无订阅也可主动停止，迟到结果无效', async () => {
    behavior = 'hold';
    const id = await conversation();
    const admission = await app.inject({
      method: 'POST',
      url: `/api/conversations/${id}/runs`,
      headers: { ...headers, cookie: a.cookie, prefer: 'respond-async' },
      payload: body(),
    });
    const path = `/api/runs/${admission.json().id}`;
    assert.equal(
      (await call('POST', path + '/cancel', {})).json().reason,
      'USER_CANCELLED',
    );
    await delay(700);
    const result = (await call('GET', path + '/events')).json();
    assert.equal(result.status, 'cancelled');
    assert.equal(result.result, null);
  });
  await t.test('无页面订阅时退出登录仍阻止后台发布', async () => {
    behavior = 'hold';
    const user = await identity();
    const created = await call(
      'POST',
      '/api/conversations',
      {
        operationId: randomUUID(),
        question: '独立问题',
        kind: 'temporary',
        age: null,
      },
      user.cookie,
    );
    const admission = await app.inject({
      method: 'POST',
      url: `/api/conversations/${created.json().id}/runs`,
      headers: { ...headers, cookie: user.cookie, prefer: 'respond-async' },
      payload: body(),
    });
    assert.equal(admission.statusCode, 202);
    const runId = admission.json().id;
    assert.equal(
      (await call('POST', '/api/auth/sign-out', {}, user.cookie)).statusCode,
      200,
    );
    await delay(750);
    const [row] = await db.select().from(runs).where(eq(runs.id, runId));
    assert.equal(row?.reason, 'SESSION_ENDED');
    assert.equal(row?.result, null);
    assert.equal(
      (await call('GET', `/api/runs/${runId}/events`, undefined, user.cookie))
        .statusCode,
      401,
    );
  });
  await t.test(
    '真实 HTTP 在结束前收到块；断线终止，不继续生成或重新付费',
    async () => {
      behavior = 'normal';
      const id = await conversation();
      const controller = new AbortController();
      const response = await fetch(`${base}/api/conversations/${id}/runs`, {
        method: 'POST',
        headers: { ...headers, cookie: a.cookie },
        body: JSON.stringify(body()),
        signal: controller.signal,
      });
      const reader = response.body!.getReader();
      let received = '';
      while (!received.includes('event: answer.block')) {
        const part = await reader.read();
        assert.equal(part.done, false);
        received += new TextDecoder().decode(part.value);
      }
      assert.ok(!received.includes('event: run.ended'));
      controller.abort();
      await reader.cancel().catch(() => {});
      await delay(350);
      const run = (
        await call('GET', `/api/conversations/${id}/runs/latest`)
      ).json();
      assert.equal(run.status, 'cancelled');
      assert.equal(run.reason, 'DISCONNECTED');
    },
  );
  await t.test(
    '登出删除 session 不被 run 外键阻止；旧流不能发布迟到结果',
    async () => {
      behavior = 'hold';
      const id = await conversation();
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      const pending = call('POST', `/api/conversations/${id}/runs`, body());
      await ready;
      started = undefined;
      const loggedOut = await call('POST', '/api/auth/sign-out', {});
      assert.equal(loggedOut.statusCode, 200);
      const stream = events((await pending).body);
      assert.ok(stream.at(-1)!.type === 'run.ended');
      const ended = stream.at(-1) as Extract<
        StreamEvent,
        { type: 'run.ended' }
      >;
      assert.equal(ended.reason, 'SESSION_ENDED');
      assert.equal(
        stream.some(
          (event) =>
            event.type === 'answer.final' || event.type === 'answer.block',
        ),
        false,
      );
      assert.equal(
        (await call('GET', `/api/runs/${stream[0]!.runId}`)).statusCode,
        401,
      );
    },
  );
  await t.test('会话过期终止活动流；服务关闭持久化终态并释放流', async () => {
    const c = await identity();
    const created = await call(
      'POST',
      '/api/conversations',
      {
        kind: 'temporary',
        age: null,
        question: '虚构过期测试',
        operationId: randomUUID(),
      },
      c.cookie,
    );
    behavior = 'hold';
    let ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const pending = call(
      'POST',
      `/api/conversations/${created.json().id}/runs`,
      body(),
      c.cookie,
    );
    await ready;
    started = undefined;
    await pool.query(
      "UPDATE session SET expires_at=now()-interval '1 minute' WHERE user_id=$1",
      [c.userId],
    );
    const expired = events((await pending).body).at(-1)!;
    assert.ok(
      expired.type === 'run.ended' && expired.reason === 'SESSION_ENDED',
    );
    const other = await call(
      'POST',
      '/api/conversations',
      {
        kind: 'temporary',
        age: null,
        question: '虚构关闭测试',
        operationId: randomUUID(),
      },
      b.cookie,
    );
    const closingApp = buildApp(
      {},
      {
        db,
        auth: createAuth(db, config),
        config,
        models: { config: modelConfig, adapter },
      },
    );
    t.after(() => closingApp.close());
    ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const closing = closingApp.inject({
      method: 'POST',
      url: `/api/conversations/${other.json().id}/runs`,
      headers: { ...headers, cookie: b.cookie },
      payload: body(),
    });
    await ready;
    started = undefined;
    await closingApp.close();
    const ended = events((await closing).body).at(-1)!;
    assert.ok(ended.type === 'run.ended' && ended.reason === 'SERVER_SHUTDOWN');
    const status = await call(
      'GET',
      `/api/runs/${ended.runId}`,
      undefined,
      b.cookie,
    );
    assert.equal(status.json().status, 'failed');
  });
});
