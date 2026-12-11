import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { todayInShanghai } from '@parenting/contracts';
import { buildApp } from '../src/app.js';
import { createAuth } from '../src/auth/auth.js';
import { readAuthConfig } from '../src/config.js';
import { createModels } from '../src/models/models.js';
import { readModelConfig } from '../src/models/config.js';
import { createKnowledgeDatabase } from './helpers/knowledge-database.js';
import { readFrames, createExcerptApp } from './helpers/excerpt-app.js';
import {
  weatherCity,
  forecastData,
  googleToolResponse,
  googleTextResponse,
} from './helpers/weather.js';

test('T10/T11 真实数据库及HTTP/SSE：工具、计额、幂等、历史和迟到隔离（外部传输为替身）', async (t) => {
  const { db, pool, cleanup } = await createKnowledgeDatabase(t);
  const authConfig = readAuthConfig({
    BETTER_AUTH_SECRET: 'synthetic-weather-secret-at-least-32-characters',
  });
  const config = {
    ...readModelConfig({
      MODEL_MODE: 'fixture',
      WEATHER_ENABLED: 'true',
      CONTEXT_SUMMARY_ENABLED: 'true',
    }),
    mode: 'google' as const,
    project: 'weather-test',
    apiKey: 'synthetic',
    model: 'gemini-3.1-flash-lite',
    rpm: 100,
    tpm: 5_000_000,
  };
  let behavior = 'normal',
    models = 0,
    tools = 0;

  let toolStarted = () => {};

  let releaseTool = () => {};

  const app = buildApp(
    {},
    {
      db,
      config: authConfig,
      auth: createAuth(db, authConfig),
      models: {
        config,
        adapter: createModels(
          config,
          async (url, init) => {
            models++;
            if (!String(url).includes(':generateContent'))
              return googleTextResponse();
            const system = JSON.parse(String(init?.body))
              .systemInstruction.parts.map(
                (part: { text: string }) => part.text,
              )
              .join('');
            return system.includes('"tool":"search_cities"')
              ? googleToolResponse('get_weather', {
                  cityId: weatherCity.id,
                  hours: behavior === 'failed' ? 2 : 1,
                })
              : googleToolResponse('search_cities', { name: '杭州' });
          },
          async (url) => {
            tools++;
            if (behavior === 'hold') {
              toolStarted();
              await new Promise<void>((resolve) => {
                releaseTool = resolve;
              });
            }
            if (String(url).includes('geocoding'))
              return Response.json({
                results:
                  behavior === 'ambiguous'
                    ? [weatherCity, { ...weatherCity, id: 2, admin1: '其他省' }]
                    : [weatherCity],
              });
            return behavior === 'failed'
              ? new Response(null, { status: 503 })
              : Response.json(
                  forecastData(
                    Date.parse(
                      new Date().toISOString().slice(0, 13) + ':00:00Z',
                    ),
                  ),
                );
          },
        ),
      },
    },
  );
  cleanup.push(() => app.close());
  const headers = { origin: authConfig.baseURL, 'x-csrf-protection': '1' };
  const credentials = {
    name: '虚构天气测试',
    email: `${randomUUID()}@example.invalid`,
    password: 'Synthetic-password-2026',
  };
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers,
        payload: credentials,
      })
    ).statusCode,
    200,
  );
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers,
    payload: credentials,
  });
  assert.equal(login.statusCode, 200);
  const cookies = login.headers['set-cookie'];
  const cookie = (Array.isArray(cookies) ? cookies : [cookies])
    .map((value) => String(value).split(';')[0])
    .join('; ');
  const ownerId = login.json().user.id;

  const call = (
    method: 'GET' | 'POST',
    url: string,
    payload?: object,
    authorized = true,
  ) =>
    app.inject({
      method,
      url,
      headers: { ...headers, ...(authorized ? { cookie } : {}) },
      ...(payload ? { payload } : {}),
    });

  async function conversation() {
    const response = await call('POST', '/api/conversations', {
      operationId: randomUUID(),
      kind: 'temporary',
      age: { kind: 'manual', months: 51, observedOn: todayInShanghai() },
      question: '杭州现在天气怎么样？',
    });
    assert.equal(response.statusCode, 201);
    return response.json().id as string;
  }

  const request = () => ({
    operationId: randomUUID(),
    expectedVersion: 1,
    message: '杭州现在天气怎么样？',
  });

  await t.test(
    '三次真实SDK请求计额、SSE最终配对、历史恢复与幂等不重发',
    async () => {
      const id = await conversation(),
        payload = request();
      const response = await call(
        'POST',
        `/api/conversations/${id}/runs`,
        payload,
      );
      assert.equal(response.statusCode, 200);
      const frames = readFrames(response.body);
      assert.equal(frames.at(-1)?.type, 'run.ended');
      const final = frames.find((event) => event.type === 'answer.final');
      assert.ok(final?.result.answerType === 'prototype');
      assert.match(final.result.text!, /天气预报 · 杭州/);
      assert.match(final.result.text!, /供应商更新时间：未知/);
      assert.equal(models, 3);
      assert.equal(tools, 2);
      const activity = frames.filter((event) => event.type === 'run.activity');
      for (const kind of ['search_cities', 'get_weather'] as const) {
        assert.deepEqual(
          activity
            .filter((event) => event.activity.kind === kind)
            .map((event) => event.activity.status),
          ['running', 'succeeded'],
        );
      }
      const quota = (
        await pool.query(
          "SELECT dimension, sum(reserved)::int n FROM model_quota_buckets WHERE project='weather-test' GROUP BY dimension ORDER BY dimension",
        )
      ).rows;
      assert.deepEqual(quota, [
        { dimension: 'rpd', n: 3 },
        { dimension: 'rpm', n: 3 },
        {
          dimension: 'tpm',
          n: 3 * (config.inputTokenReserve + config.maxOutputTokens),
        },
      ]);
      const row = (
        await pool.query(
          'SELECT input_tokens, output_tokens FROM runs WHERE id=$1',
          [final.runId],
        )
      ).rows[0];
      assert.deepEqual(row, { input_tokens: 40, output_tokens: 20 });
      assert.equal(
        (await call('POST', `/api/conversations/${id}/runs`, payload)).json()
          .status,
        'completed',
      );
      const history = (
        await call('GET', `/api/conversations/${id}/messages`)
      ).json();
      assert.match(JSON.stringify(history), /天气预报 · 杭州/);
      assert.equal(models, 3);
      assert.equal(
        (await call('GET', `/api/runs/${final.runId}`, undefined, false))
          .statusCode,
        401,
      );
    },
  );

  await t.test('有效缓存明确记录复用，不冒充新预报获取', async () => {
    const beforeTools = tools;
    const response = await call(
      'POST',
      `/api/conversations/${await conversation()}/runs`,
      request(),
    );
    const frames = readFrames(response.body);
    assert.ok(
      frames.some(
        (event) =>
          event.type === 'run.activity' &&
          event.activity.kind === 'get_weather' &&
          event.activity.status === 'succeeded' &&
          event.activity.summary.includes('有效缓存'),
      ),
    );
    const final = frames.find((event) => event.type === 'answer.final');
    assert.ok(final?.result.answerType === 'prototype');
    assert.match(final.result.text!, /十分钟内缓存/);
    assert.equal(tools, beforeTools + 1, '只查询城市，不重复请求预报');
  });

  for (const state of ['ambiguous', 'failed']) {
    await t.test(`${state}：不伪造预报成功`, async () => {
      behavior = state;
      const id = await conversation();
      const response = await call(
        'POST',
        `/api/conversations/${id}/runs`,
        request(),
      );
      const frames = readFrames(response.body);
      const final = frames.find((event) => event.type === 'answer.final');
      assert.ok(final?.result.answerType === 'prototype');
      assert.match(
        final.result.text!,
        state === 'ambiguous' ? /多个匹配地点/ : /未取得有效/,
      );
      assert.doesNotMatch(final.result.text!, /天气预报 ·/);
      const activity = frames.filter((event) => event.type === 'run.activity');
      assert.ok(
        activity.some(
          (event) =>
            event.activity.status ===
            (state === 'ambiguous' ? 'needs_input' : 'failed'),
        ),
      );
      if (state === 'ambiguous')
        assert.ok(
          !activity.some((event) => event.activity.kind === 'get_weather'),
        );
    });
  }

  for (const reason of [
    'USER_CANCELLED',
    'SESSION_ENDED',
    'CONTEXT_CHANGED',
  ] as const) {
    await t.test(
      `工具等待中${reason}，忽略取消的迟到传输也不能继续调用`,
      async () => {
        behavior = 'hold';
        const id = await conversation();
        const beforeModels = models,
          beforeTools = tools;
        const started = new Promise<void>((resolve) => {
          toolStarted = resolve;
        });
        const pending = call(
          'POST',
          `/api/conversations/${id}/runs`,
          request(),
        );
        await started;
        const latest = (
          await call('GET', `/api/conversations/${id}/runs/latest`)
        ).json();
        assert.ok(latest.id);
        if (reason === 'USER_CANCELLED')
          assert.equal(
            (await call('POST', `/api/runs/${latest.id}/cancel`, {})).json()
              .status,
            'cancelled',
          );
        else if (reason === 'SESSION_ENDED')
          await pool.query(
            "UPDATE session SET expires_at=now()-interval '1 second' WHERE user_id=$1",
            [ownerId],
          );
        else
          await pool.query(
            'UPDATE conversations SET version=version+1 WHERE id=$1',
            [id],
          );
        const response = await pending;
        releaseTool();
        const frames = readFrames(response.body);
        const last = frames.at(-1);
        assert.ok(last?.type === 'run.ended');
        assert.equal(last.reason, reason);
        assert.equal(
          frames.some((event) => event.type === 'answer.final'),
          false,
        );
        assert.equal(models, beforeModels + 1);
        assert.equal(tools, beforeTools + 1);
        if (reason === 'SESSION_ENDED')
          await pool.query(
            "UPDATE session SET expires_at=now()+interval '1 hour' WHERE user_id=$1",
            [ownerId],
          );
      },
    );
  }
  await t.test(
    '截图两个整周请求走固定范围提示，零额外出站且记录零模型用量',
    async () => {
      const beforeModels = models,
        beforeTools = tools;
      for (const message of ['最近一周成都天气', '最近一周成都市锦江区天气']) {
        const id = await conversation();
        const response = await call('POST', `/api/conversations/${id}/runs`, {
          ...request(),
          message,
        });
        const final = readFrames(response.body).find(
          (event) => event.type === 'answer.final',
        );
        assert.ok(final?.result.answerType === 'prototype');
        assert.match(final.result.text!, /1–6 小时/);
        assert.doesNotMatch(
          final.result.text!,
          /孩子|年龄|实时观测|多个匹配地点/,
        );
        const usage = (
          await pool.query(
            'SELECT input_tokens, output_tokens FROM runs WHERE id=$1',
            [final.runId],
          )
        ).rows[0];
        assert.deepEqual(usage, { input_tokens: 0, output_tokens: 0 });
      }
      assert.equal(models, beforeModels);
      assert.equal(tools, beforeTools);
    },
  );
});

test('知识路径开启天气开关采用 B 生成，不启动混合工具循环', async (t) => {
  const h = await createExcerptApp(t, {
    ...readModelConfig({
      MODEL_MODE: 'fixture',
      WEATHER_ENABLED: 'true',
      CONTEXT_SUMMARY_ENABLED: 'true',
    }),
    mode: 'google',
    apiKey: 'synthetic',
    model: 'gemini-3.1-flash-lite',
  });
  await h.seed('WEATHER-BOUNDARY', '成人陪同轮流滚球，愿意停止时就停止。');
  const id = await h.conversation();
  const response = await h.call(
    'POST',
    `/api/conversations/${id}/runs`,
    h.request(),
  );
  const frames = readFrames(response.body);
  const final = frames.find((event) => event.type === 'answer.final');
  assert.equal(final?.result.answerType, 'knowledge-chat');
  assert.equal(h.counts.generations, 1);
  assert.equal(
    frames.some((event) =>
      ['answer.delta', 'reasoning.delta'].includes(event.type),
    ),
    true,
  );
  assert.ok(
    !frames.some(
      (event) =>
        event.type === 'run.activity' &&
        ['search_cities', 'get_weather', 'summarizing'].includes(
          event.activity.kind,
        ),
    ),
  );
});
