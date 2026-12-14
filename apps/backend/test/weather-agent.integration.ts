import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import {
  normalizeChatInput,
  todayInShanghai,
  type StreamEvent,
} from '@parenting/contracts';
import { buildApp } from '../src/app.js';
import { createAuth } from '../src/auth/auth.js';
import { readAuthConfig } from '../src/config.js';
import { createModels } from '../src/models/models.js';
import { readModelConfig } from '../src/models/config.js';
import { runs } from '../src/db/schema.js';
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
      assert.ok(final?.result.answerType === 'chat');
      assert.match(final.result.text!, /天气预报 · 杭州/);
      assert.match(final.result.text!, /供应商更新时间：未知/);
      assert.equal(models, 3);
      assert.equal(tools, 2);
      const activity = frames.filter((event) => event.type === 'run.activity');
      for (const kind of [
        'planning_weather_city',
        'search_cities',
        'planning_weather_period',
        'get_weather',
      ] as const) {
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
    assert.ok(final?.result.answerType === 'chat');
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
      assert.ok(final?.result.answerType === 'chat');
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
        assert.ok(final?.result.answerType === 'chat');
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

test('知识聊天无天气需求和超窗历史时不额外调用', async (t) => {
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
        [
          'planning_weather_city',
          'search_cities',
          'planning_weather_period',
          'get_weather',
          'summarizing',
        ].includes(event.activity.kind),
    ),
  );
});

test('知识、天气及摘要同轮组合，共用四次调用并隔离阶段载荷', async (t) => {
  const config = {
    ...readModelConfig({
      MODEL_MODE: 'fixture',
      WEATHER_ENABLED: 'true',
      CONTEXT_SUMMARY_ENABLED: 'true',
    }),
    mode: 'google' as const,
    project: 'mixed-chat-test',
    apiKey: 'synthetic',
    model: 'gemini-3.1-flash-lite',
  };
  const oldQuestion = normalizeChatInput('我只有十分钟，活动只能用一条毛巾。');
  const cardText = '成人陪同轮流滚球，孩子表示想停止时就停止。';
  const calls: { kind: string; body: string }[] = [];
  const weatherCalls: string[] = [];
  let cityFound = true;
  const h = await createExcerptApp(
    t,
    config,
    createModels(
      config,
      async (url, init) => {
        const body = String(init?.body);
        if (!String(url).includes(':generateContent')) {
          calls.push({ kind: 'answer', body });
          return googleTextResponse('轮流滚球，孩子想停就停。[cite:K1]');
        }
        const request = JSON.parse(body);
        if (request.tools) {
          calls.push({ kind: 'weather', body });
          const system = request.systemInstruction.parts
            .map((part: { text: string }) => part.text)
            .join('');
          return system.includes('"tool":"search_cities"')
            ? googleToolResponse('get_weather', {
                cityId: weatherCity.id,
                hours: 1,
              })
            : googleToolResponse('search_cities', {
                name: cityFound ? '杭州' : '苏州',
              });
        }
        calls.push({ kind: 'summary', body });
        return Response.json({
          candidates: [
            {
              index: 0,
              content: {
                role: 'model',
                parts: [
                  { text: '{"items":[{"source":"u0","kind":"constraint"}]}' },
                ],
              },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: {
            promptTokenCount: 6,
            candidatesTokenCount: 4,
            totalTokenCount: 10,
          },
        });
      },
      async (url) => {
        if (String(url).includes('geocoding')) {
          weatherCalls.push('search');
          return Response.json({ results: cityFound ? [weatherCity] : [] });
        }
        weatherCalls.push('forecast');
        return Response.json(
          forecastData(
            Date.parse(new Date().toISOString().slice(0, 13) + ':00:00Z'),
          ),
        );
      },
    ),
  );
  await h.seed('MIXED-CHAT', cardText);
  const queries: string[] = [];
  const embed = h.knowledge.embed;
  h.knowledge.embed = (text, task, signal) => {
    queries.push(text);
    return embed(text, task, signal);
  };
  const id = await h.conversation();
  const old = readFrames(
    (
      await h.call(
        'POST',
        `/api/conversations/${id}/runs`,
        h.request(oldQuestion),
      )
    ).body,
  ).find((event) => event.type === 'answer.final');
  assert.ok(
    old?.result.answerType === 'knowledge-chat' && old.result.knowledgeProvided,
  );
  assert.deepEqual(
    calls.map(({ kind }) => kind),
    ['answer'],
  );
  const [source] = await h.db.select().from(runs).where(eq(runs.id, old.runId));
  assert.ok(source);
  await h.db.insert(runs).values(
    Array.from({ length: 6 }, (_, index) => ({
      ...source,
      id: randomUUID(),
      operationId: randomUUID(),
      inputText: `近期普通活动问题 ${index}`,
      createdAt: new Date(source.createdAt.getTime() + index + 1),
      result: {
        ...old.result,
        citations: [],
        knowledgeProvided: false,
        retrievalStatus: 'empty' as const,
        text: '近轮助手正文不进入天气规划。',
      },
    })),
  );
  const care = normalizeChatInput('怎样陪孩子在家轮流滚球？');
  const question = normalizeChatInput(`杭州现在天气怎么样？另外，${care}`);
  const frames = readFrames(
    (await h.call('POST', `/api/conversations/${id}/runs`, h.request(question)))
      .body,
  );
  const final = frames.find((event) => event.type === 'answer.final');
  assert.ok(final?.result.answerType === 'knowledge-chat');
  assert.match(final.result.text, /天气预报 · 杭州/);
  assert.equal(final.result.citations.length, 1);
  assert.deepEqual(queries, [oldQuestion, care]);
  assert.deepEqual(
    calls.slice(1).map(({ kind }) => kind),
    ['summary', 'weather', 'weather', 'answer'],
  );
  assert.deepEqual(weatherCalls, ['search', 'forecast']);
  assert.ok(calls[1]?.body.includes(oldQuestion));
  for (const { body } of calls.slice(2, 4)) {
    assert.ok(body.includes(question));
    for (const excluded of [
      oldQuestion,
      cardText,
      '近轮助手正文不进入天气规划。',
    ])
      assert.ok(!body.includes(excluded));
  }
  for (const expected of [
    oldQuestion,
    question,
    cardText,
    'factsAlreadyDisplayed',
  ])
    assert.ok(calls[4]?.body.includes(expected));
  const [accounting] = (
    await h.pool.query(
      'SELECT input_tokens, output_tokens FROM runs WHERE id=$1',
      [final.runId],
    )
  ).rows;
  assert.deepEqual(accounting, { input_tokens: 46, output_tokens: 24 });
  const [saved] = (
    await h.pool.query(
      'SELECT covered_through_id, created_by_run_id FROM conversation_summaries WHERE conversation_id=$1',
      [id],
    )
  ).rows;
  assert.deepEqual(saved, {
    covered_through_id: old.runId,
    created_by_run_id: final.runId,
  });
  const [quota] = (
    await h.pool.query(
      "SELECT sum(reserved)::int AS total FROM model_quota_buckets WHERE project=$1 AND dimension='rpd'",
      [config.project],
    )
  ).rows;
  assert.equal(quota.total, 5);

  cityFound = false;
  const other = await h.conversation();
  const fallback = readFrames(
    (
      await h.call(
        'POST',
        `/api/conversations/${other}/runs`,
        h.request(`苏州天气怎样？另外，${care}`),
      )
    ).body,
  ).find((event) => event.type === 'answer.final');
  assert.ok(fallback?.result.answerType === 'knowledge-chat');
  assert.match(fallback.result.text, /尚未查询天气/);
  assert.equal(fallback.result.citations.length, 1);
  assert.deepEqual(queries, [oldQuestion, care, care]);
  assert.deepEqual(
    calls.slice(5).map(({ kind }) => kind),
    ['weather', 'answer'],
  );
});

test('截图两种杭州提问在城市搜索重复时取得预报，纯天气跳过检索', async (t) => {
  const config = {
    ...readModelConfig({ MODEL_MODE: 'fixture', WEATHER_ENABLED: 'true' }),
    mode: 'google' as const,
    project: 'verified-city-test',
    apiKey: 'synthetic',
  };
  let searches = 0;
  let cityFound = true;
  const h = await createExcerptApp(
    t,
    config,
    createModels(
      config,
      async (url, init) => {
        if (String(url).includes(':generateContent'))
          return googleToolResponse('search_cities', { name: '杭州' });
        return googleTextResponse(
          String(init?.body).includes('轮流滚球')
            ? '通用建议：轮流滚球时，让孩子先选择由谁开始。'
            : '以上是当前时段的小时预报。',
        );
      },
      async (url) => {
        if (String(url).includes('geocoding')) {
          searches++;
          return Response.json({ results: cityFound ? [weatherCity] : [] });
        }
        return Response.json(
          forecastData(
            Date.parse(new Date().toISOString().slice(0, 13) + ':00:00Z'),
          ),
        );
      },
    ),
  );
  const pure = '杭州现在天气怎么样';
  const mixed = '杭州现在天气怎么样,出门后怎么陪孩子轮流滚球?';
  for (const [index, question] of [pure, mixed].entries()) {
    const id = await h.conversation();
    const frames = readFrames(
      (
        await h.call(
          'POST',
          `/api/conversations/${id}/runs`,
          h.request(question),
        )
      ).body,
    );
    const final = frames.find((event) => event.type === 'answer.final');
    assert.ok(
      final?.result.answerType === (index === 0 ? 'chat' : 'knowledge-chat'),
    );
    assert.match(final.result.text!, /天气预报 · 杭州/);
    assert.doesNotMatch(final.result.text!, /未重复执行/);
    if (index === 1) assert.match(final.result.text!, /通用建议.*轮流滚球/);
    assert.equal(h.counts.embeddings, index);
    assert.equal(searches, index + 1);
    const started = frames.flatMap((event) =>
      event.type === 'run.activity' && event.activity.status === 'running'
        ? [event.activity.kind]
        : [],
    );
    assert.deepEqual(started, [
      ...(index === 0 ? [] : ['retrieving']),
      'planning_weather_city',
      'search_cities',
      'planning_weather_period',
      'get_weather',
      'generating',
    ]);
  }
  cityFound = false;
  const id = await h.conversation();
  const response = await h.call(
    'POST',
    `/api/conversations/${id}/runs`,
    h.request(mixed),
  );
  const final = readFrames(response.body).find(
    (event) => event.type === 'answer.final',
  );
  assert.ok(final?.result.answerType === 'knowledge-chat');
  assert.match(final.result.text, /尚未查询天气/);
  assert.match(final.result.text, /通用建议.*轮流滚球/);
});

test('成都天气后追问穿衣，先给建议并仅附简明天气依据', async (t) => {
  const config = {
    ...readModelConfig({ MODEL_MODE: 'fixture', WEATHER_ENABLED: 'true' }),
    mode: 'google' as const,
    project: 'clothing-followup-test',
    apiKey: 'synthetic',
  };
  const city = {
    ...weatherCity,
    id: 1815286,
    name: '成都市',
    admin1: '四川',
    latitude: 30.67,
    longitude: 104.07,
  };
  const first = '今天成都天气怎么样呢';
  const next = '小朋友出去玩怎么穿呢';
  const bodies: string[] = [];
  const h = await createExcerptApp(
    t,
    config,
    createModels(
      config,
      async (url, init) => {
        const body = String(init?.body);
        const system = JSON.parse(body)
          .systemInstruction.parts.map((part: { text: string }) => part.text)
          .join('');
        if (String(url).includes(':generateContent')) {
          assert.ok(body.includes(first));
          return system.includes('"tool":"search_cities"')
            ? googleToolResponse('get_weather', { cityId: city.id })
            : googleToolResponse('search_cities', { name: '成都' });
        }
        bodies.push(system);
        return googleTextResponse(
          body.includes(next)
            ? '穿长袖打底和可随活动增减的防风外套。'
            : '外出时留意体感和风。',
        );
      },
      async (url) =>
        String(url).includes('geocoding')
          ? Response.json({ results: [city] })
          : Response.json({
              ...forecastData(
                Date.parse(new Date().toISOString().slice(0, 13) + ':00:00Z'),
              ),
              latitude: city.latitude,
              longitude: city.longitude,
            }),
    ),
  );
  const id = await h.conversation(36);
  for (const [index, question] of [first, next].entries()) {
    const response = await h.call(
      'POST',
      `/api/conversations/${id}/runs`,
      h.request(question),
    );
    const final = readFrames(response.body).find(
      (event) => event.type === 'answer.final',
    );
    assert.ok(final?.result.answerType === (index ? 'knowledge-chat' : 'chat'));
    const text = final.result.text!;
    if (!index) {
      assert.match(text, /天气预报 · 成都市/);
      assert.match(text, /供应商更新时间/);
      assert.equal(h.counts.embeddings, 0);
      continue;
    }
    assert.match(
      text,
      /^\*\*穿衣建议（通用）\*\*[\s\S]*穿长袖[\s\S]*天气依据 · 成都市/,
    );
    assert.doesNotMatch(text, /供应商更新时间|天气预报 ·|适用时段/);
    assert.match(text, /体感 10 °C.*风速 8 km\/h.*降水概率 20%/);
    assert.match(text, /https:\/\/open-meteo.com\//);
    assert.match(text, /获取 .*（(?:缓存|本次获取)，供应商更新未知）/);
    assert.match(bodies[1]!, /本轮只回答怎么穿/);
    assert.equal(h.counts.embeddings, 1);
    if (final.result.answerType === 'knowledge-chat')
      assert.deepEqual(final.result.citations, []);
  }
});

test(
  '命中知识库与天气时，预报先到，后续等待在首段有引用的正文到达时结束',
  { timeout: 25000 },
  async (t) => {
    const config = {
      ...readModelConfig({ MODEL_MODE: 'fixture', WEATHER_ENABLED: 'true' }),
      mode: 'google' as const,
      project: 'weather-handoff-test',
      apiKey: 'synthetic',
    };

    let release = () => {};

    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const suggestion = '让宝宝看见你的脸，轻声告诉他你正在做什么。';
    let generationCalls = 0;
    const h = await createExcerptApp(
      t,
      config,
      createModels(
        config,
        async (url) => {
          if (String(url).includes(':generateContent'))
            return googleToolResponse('search_cities', { name: '杭州' });
          generationCalls++;
          await pending;
          return googleTextResponse(`${suggestion}[cite:K1]`);
        },
        async (url) =>
          Response.json(
            String(url).includes('geocoding')
              ? { results: [weatherCity] }
              : forecastData(
                  Date.parse(new Date().toISOString().slice(0, 13) + ':00:00Z'),
                ),
          ),
      ),
    );
    await h.seed('WEATHER-HANDOFF', suggestion, { minMonths: 0, maxMonths: 1 });
    const id = await h.conversation(0);
    const base = await h.app.listen({ host: '127.0.0.1', port: 0 });
    const response = await fetch(`${base}/api/conversations/${id}/runs`, {
      method: 'POST',
      headers: { ...h.headers, cookie: h.owner.cookie },
      body: JSON.stringify(
        h.request(
          '照护新生儿时，怎样看着宝宝、轻声和他说话？顺便查一下杭州现在的天气。',
        ),
      ),
      signal: AbortSignal.timeout(20000),
    });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      const isForecast = (event: StreamEvent) =>
        event.type === 'answer.delta' &&
        event.delta.includes('天气预报 · 杭州');

      while (
        !readFrames(buffer.slice(0, buffer.lastIndexOf('\n\n') + 2)).some(
          isForecast,
        )
      ) {
        const part = await reader.read();
        assert.ok(!part.done, '预报应在最终模型释放前到达');
        buffer += decoder.decode(part.value, { stream: true });
      }
      const visible = readFrames(
        buffer.slice(0, buffer.lastIndexOf('\n\n') + 2),
      );
      const waiting = visible.findIndex(
        (event) =>
          event.type === 'run.progress' &&
          event.phase === 'answering_after_weather',
      );
      assert.ok(waiting >= 0 && waiting < visible.findIndex(isForecast));
      assert.ok(!buffer.includes(suggestion));
      release();
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        buffer += decoder.decode(part.value, { stream: true });
      }
      const events = readFrames(buffer);
      const started = events.findIndex(
        (event, index) =>
          index > waiting &&
          event.type === 'run.progress' &&
          event.phase === 'generating',
      );
      assert.ok(started > waiting);
      const firstWords = events[started + 1];
      assert.ok(firstWords?.type === 'answer.delta');
      assert.ok(suggestion.startsWith(firstWords.delta));
      const final = events.find((event) => event.type === 'answer.final');
      assert.ok(final?.result.answerType === 'knowledge-chat');
      assert.equal(final.result.retrievalStatus, 'matched');
      assert.ok(final.result.text.includes(suggestion));
      assert.equal(final.result.citations.length, 1);
      assert.equal(generationCalls, 1);
    } finally {
      release();
      await reader.cancel();
    }
  },
);

test(
  '两段天气规划在模型挂起时实时发送进度，取消后不继续查询预报',
  { timeout: 25000 },
  async (t) => {
    const config = {
      ...readModelConfig({ MODEL_MODE: 'fixture', WEATHER_ENABLED: 'true' }),
      mode: 'google' as const,
      project: 'weather-progress-test',
      apiKey: 'synthetic',
    };

    const gate = () => {
      let release = () => {};

      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { pending, release };
    };

    const city = gate();
    const period = gate();
    const cityEntered = gate();
    const periodEntered = gate();
    let planningCalls = 0;
    let weatherCalls = 0;
    const h = await createExcerptApp(
      t,
      config,
      createModels(
        config,
        async () => {
          if (++planningCalls === 1) {
            cityEntered.release();
            await city.pending;
            return googleToolResponse('search_cities', { name: '杭州' });
          }
          periodEntered.release();
          await period.pending;
          return googleToolResponse('get_weather', { cityId: weatherCity.id });
        },
        async () => {
          weatherCalls++;
          return Response.json({ results: [weatherCity] });
        },
      ),
    );
    const id = await h.conversation();
    const base = await h.app.listen({ host: '127.0.0.1', port: 0 });
    const response = await fetch(`${base}/api/conversations/${id}/runs`, {
      method: 'POST',
      headers: { ...h.headers, cookie: h.owner.cookie },
      body: JSON.stringify(
        h.request('杭州现在天气怎么样，出门后怎么陪孩子轮流滚球？'),
      ),
      signal: AbortSignal.timeout(20000),
    });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const events: StreamEvent[] = [];
    let pending = '';

    const until = async (predicate: (event: StreamEvent) => boolean) => {
      while (!events.some(predicate)) {
        const next = await reader.read();
        assert.equal(next.done, false, '预期阶段应在流关闭前到达');
        const frames = (
          pending + decoder.decode(next.value, { stream: true })
        ).split('\n\n');
        pending = frames.pop()!;
        events.push(...readFrames(frames.join('\n\n')));
      }
    };

    try {
      await until(
        (event) =>
          event.type === 'run.activity' &&
          event.activity.kind === 'planning_weather_city' &&
          event.activity.status === 'running',
      );
      await cityEntered.pending;
      assert.equal(weatherCalls, 0);
      assert.ok(
        events.some(
          (event) =>
            event.type === 'run.activity' &&
            event.activity.kind === 'retrieving' &&
            event.activity.status === 'empty',
        ),
      );
      city.release();
      await until(
        (event) =>
          event.type === 'run.activity' &&
          event.activity.kind === 'planning_weather_period' &&
          event.activity.status === 'running',
      );
      await periodEntered.pending;
      assert.equal(weatherCalls, 1);
      assert.ok(
        events.some(
          (event) =>
            event.type === 'run.activity' &&
            event.activity.kind === 'search_cities' &&
            event.activity.status === 'succeeded',
        ),
      );
      const run = events.find((event) => event.type === 'run.started');
      assert.ok(run);
      const cancelled = await h.call(
        'POST',
        `/api/runs/${run.runId}/cancel`,
        {},
      );
      assert.equal(cancelled.json().status, 'cancelled');
      period.release();
      await until((event) => event.type === 'run.ended');
      assert.ok(
        events.some(
          (event) => event.type === 'run.ended' && event.status === 'cancelled',
        ),
      );
      assert.ok(
        !events.some(
          (event) =>
            event.type === 'answer.final' ||
            (event.type === 'run.activity' &&
              event.activity.kind === 'get_weather'),
        ),
      );
      assert.equal(weatherCalls, 1);
    } finally {
      city.release();
      period.release();
      await reader.cancel();
    }
  },
);
