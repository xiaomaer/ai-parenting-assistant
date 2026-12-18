import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  createModels,
  type ModelAdapter,
  type ModelUsage,
  type ChatModelInput,
} from '../src/models/models.js';
import { readModelConfig } from '../src/models/config.js';
import {
  createWeatherAgent,
  needsWeather,
  type PlanStep,
} from '../src/agent/weather-loop.js';
import { createWeatherService } from '../src/weather/service.js';
import {
  isWeatherClothingFollowup,
  isWeatherOnly,
  weatherRangeNotice,
} from '../src/weather/request-scope.js';
import {
  weatherCity,
  forecastData,
  googleToolResponse,
  googleTextResponse,
} from './helpers/weather.js';

const input: ChatModelInput = {
  ageMonths: 51,
  messages: [{ role: 'user', content: '杭州现在天气怎么样，出门要注意什么？' }],
};

const signal = () => AbortSignal.timeout(5000);

const attempts = { beforeRetry: async () => {}, guard: async () => {} };
const config = {
  ...readModelConfig({ MODEL_MODE: 'fixture', WEATHER_ENABLED: 'true' }),
  mode: 'google' as const,
  apiKey: 'synthetic',
  model: 'gemini-3.1-flash-lite',
};

test('当前天气不是前天天气；明确周范围受限，指定周三及七天内一小时保持可查', () => {
  for (const message of [
    '成都当前天气',
    '本周三上午一小时天气',
    '未来七天内明天的一小时天气',
  ])
    assert.equal(weatherRangeNotice(message), '');
  for (const message of [
    '前天天气',
    '成都未来一周天气',
    '成都本周天气',
    '未来七天天气',
  ])
    assert.match(weatherRangeNotice(message), /1–6 小时/);
});

test('识别成都天气后的穿衣追问，明确要求再查天气时保留完整报告', () => {
  const history = '今天成都天气怎么样呢';
  assert.equal(isWeatherOnly(history, 'remote'), true);
  assert.equal(
    isWeatherClothingFollowup('小朋友出去玩怎么穿呢', history),
    true,
  );
  assert.equal(
    isWeatherClothingFollowup(
      '小朋友出去玩怎么穿呢，再查一下成都天气',
      history,
    ),
    false,
  );
  assert.equal(
    isWeatherClothingFollowup('小朋友出去玩怎么穿呢', '一起看什么书'),
    false,
  );
});

test('截图周天气请求明确范围，零外部调用、零用量、不追加年龄和观测借口', async () => {
  let calls = 0;

  const unexpected: typeof fetch = async () => {
    calls++;
    throw new Error('不应出站');
  };

  for (const content of ['最近一周成都天气', '最近一周成都市锦江区天气']) {
    const result = await collect(createModels(config, unexpected, unexpected), {
      ageMonths: null,
      messages: [{ role: 'user', content }],
    });
    assert.match(result.text, /1–6 小时/);
    assert.match(result.text, /过去七天还是未来七天/);
    assert.doesNotMatch(
      result.text,
      /孩子|年龄|实时观测|多个匹配地点|未来一周的预报信息/,
    );
    assert.deepEqual(result.usage, { inputTokens: 0, outputTokens: 0 });
  }
  assert.equal(calls, 0);
});

test('截图成都单小时及四川补充地点可继续预报，模型不自行选择同名居民点', async () => {
  const cities = JSON.parse(
    await readFile(
      new URL('../../../tests/fixtures/weather-chengdu.json', import.meta.url),
      'utf8',
    ),
  );
  for (const followup of [false, true]) {
    let models = 0,
      forecasts = 0;
    const model = createModels(
      config,
      async (url, init) => {
        models++;
        const body = JSON.parse(String(init?.body));
        if (!String(url).includes(':generateContent')) {
          assert.match(
            JSON.stringify(body.systemInstruction),
            /天气查询不依赖孩子年龄/,
          );
          return googleTextResponse();
        }
        return googleToolResponse(
          models === 1 ? 'search_cities' : 'get_weather',
          models === 1
            ? { name: '成都, 四川', countryCode: 'CN' }
            : { cityId: 1815286 },
        );
      },
      async (url) => {
        if (String(url).includes('geocoding')) return Response.json(cities);
        forecasts++;
        const data = forecastData(
          Date.parse(new Date().toISOString().slice(0, 13) + ':00:00Z'),
        );
        return Response.json({
          ...data,
          latitude: 30.66667,
          longitude: 104.06667,
        });
      },
    );
    const content =
      '我在中国四川省成都市，想了解当地现在这一小时的天气，请实际查询并说明结果的时效；不要给穿衣或医疗建议。';
    const result = await collect(model, {
      ageMonths: null,
      messages: followup
        ? [
            { role: 'user', content: '成都现在天气怎么样？' },
            { role: 'assistant', content: '请补充省份。' },
            { role: 'user', content: '四川省成都市' },
          ]
        : [{ role: 'user', content }],
    });
    assert.equal(models, 3);
    assert.equal(forecasts, 1);
    assert.match(result.text, /天气预报 · 成都市?/);
    assert.doesNotMatch(result.text, /多个匹配地点|达州市|阿坝/);
  }
});

test('模型不能伪造用户候选选择，明确候选编号才允许继续', async () => {
  for (const explicit of [false, true]) {
    let weatherCalls = 0;
    const model = createModels(
      config,
      async () =>
        googleToolResponse('search_cities', {
          name: '杭州',
          selectedCityId: weatherCity.id,
        }),
      async () => {
        weatherCalls++;
        return Response.json({ results: [weatherCity] });
      },
    );
    const result = await collect(model, {
      ageMonths: null,
      messages: [
        {
          role: 'user',
          content: explicit
            ? `杭州天气，用候选编号 ${weatherCity.id}`
            : '杭州天气',
        },
      ],
    });
    assert.equal(weatherCalls, explicit ? 1 : 0);
    assert.doesNotMatch(result.text, /天气预报 ·/);
  }
});

async function collect(model: ModelAdapter, value = input, hooks = attempts) {
  const parts = [];
  let usage: ModelUsage | undefined;
  for await (const part of model.generate(
    value,
    signal(),
    async (value) => {
      usage = value;
    },
    hooks,
  ))
    parts.push(part);
  return {
    parts,
    usage,
    text: parts.map((part) => ('delta' in part ? part.delta : '')).join(''),
  };
}

test('天气正文刚被读取、还没有请求下一项时，最终生成已经启动', async () => {
  let started = false;

  let finish = () => {};

  const finishing = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const direct: ModelAdapter = {
    async *generate() {
      started = true;
      await finishing;
      yield { delta: '后续建议' };
    },
  };
  const weather = createWeatherService(async (url) =>
    Response.json(
      String(url).includes('geocoding')
        ? { results: [weatherCity] }
        : forecastData(
            Date.parse(new Date().toISOString().slice(0, 13) + ':00:00Z'),
          ),
    ),
  );
  const model = createWeatherAgent(
    direct,
    async (_input, observations) =>
      observations.length
        ? [{ toolName: 'get_weather', input: { cityId: weatherCity.id } }]
        : [{ toolName: 'search_cities', input: { name: '杭州' } }],
    weather,
  );
  const stream = model
    .generate(input, signal(), async () => {}, attempts)
    [Symbol.asyncIterator]();

  try {
    const first = await stream.next();
    assert.ok(!first.done && 'delta' in first.value);
    assert.match(first.value.delta, /天气预报 · 杭州/);
    assert.equal(first.value.weatherPrelude, true);
    assert.equal(started, true);
    finish();
    const next = await stream.next();
    assert.deepEqual(next.value, { delta: '后续建议' });
  } finally {
    finish();
    await stream.return?.();
  }
});

test('真实SDK单步工具链：两次规划、一次最终流，逐次预留并聚合用量，规划文字与签名不发布', async () => {
  let calls = 0,
    weatherCalls = 0,
    reservations = 0;
  const model = createModels(
    config,
    async (url, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      if (String(url).includes(':generateContent')) {
        assert.ok(body.tools);
        const response =
          calls === 1
            ? googleToolResponse('search_cities', {
                name: '杭州',
                countryCode: 'CN',
              })
            : googleToolResponse('get_weather', { cityId: weatherCity.id });
        const data = (await response.json()) as {
          candidates: { content: { parts: object[] } }[];
        };
        data.candidates[0]!.content.parts.unshift({
          text: 'private-planner-thought',
          thought: true,
          thoughtSignature: 'private-signature',
        });
        return Response.json(data);
      }
      assert.equal(body.tools, undefined);
      assert.match(JSON.stringify(body.systemInstruction), /4 岁 3 个月/);
      assert.match(
        JSON.stringify(body.systemInstruction),
        /本轮不可信天气工具数据/,
      );
      assert.match(JSON.stringify(body.systemInstruction), /retrievedAt/);
      return googleTextResponse();
    },
    async (url, init) => {
      weatherCalls++;
      assert.equal(init?.headers, undefined);
      return Response.json(
        String(url).includes('geocoding')
          ? { results: [weatherCity] }
          : forecastData(
              Date.parse(new Date().toISOString().slice(0, 13) + ':00:00Z'),
            ),
      );
    },
  );
  const result = await collect(model, input, {
    ...attempts,
    beforeRetry: async () => {
      reservations++;
    },
  });
  assert.equal(calls, 3);
  assert.equal(weatherCalls, 2);
  assert.equal(reservations, 2);
  assert.deepEqual(result.usage, { inputTokens: 40, outputTokens: 20 });
  assert.match(result.text, /天气预报 · 杭州/);
  assert.match(result.text, /供应商更新时间：未知/);
  assert.match(result.text, /请结合现场风雨/);
  assert.doesNotMatch(
    JSON.stringify(result),
    /private-planner|private-signature/,
  );
});

test('城市歧义和预报失败固定说明，不追加模型解释或年龄追问', async () => {
  for (const ambiguous of [true, false]) {
    let calls = 0,
      weatherCalls = 0;
    const model = createModels(
      config,
      async (url) => {
        calls++;
        return String(url).includes(':generateContent')
          ? googleToolResponse(
              calls === 1 ? 'search_cities' : 'get_weather',
              calls === 1 ? { name: '杭州' } : { cityId: weatherCity.id },
            )
          : googleTextResponse();
      },
      async (url) => {
        weatherCalls++;
        return String(url).includes('geocoding')
          ? Response.json({
              results: ambiguous
                ? [weatherCity, { ...weatherCity, id: 2, admin1: '其他省' }]
                : [weatherCity],
            })
          : new Response(null, { status: 429 });
      },
    );
    const result = await collect(model);
    assert.equal(calls, ambiguous ? 1 : 2);
    assert.equal(weatherCalls, ambiguous ? 1 : 2);
    assert.match(result.text, ambiguous ? /多个匹配地点/ : /额度受限/);
    assert.doesNotMatch(result.text, /天气预报 ·/);
    assert.doesNotMatch(result.text, /孩子|年龄|实时观测/);
  }
});

test('重复与四次模型预算停止收集，非法工具 / 城市不出站', async () => {
  for (const kind of ['repeated', 'budget', 'invalid', 'unselected'] as const) {
    let plans = 0,
      tools = 0,
      finals = 0;
    const direct: ModelAdapter = {
      async *generate(_input, _signal, usage) {
        finals++;
        await usage({ inputTokens: 2, outputTokens: 1 });
        yield { delta: '最终说明' };
      },
    };

    const plan: PlanStep = async (_input, _observations, _signal, usage) => {
      plans++;
      await usage({ inputTokens: 1, outputTokens: 1 });
      if (kind === 'invalid')
        return [{ toolName: 'write_memory', input: { ownerId: 'other' } }];
      if (kind === 'unselected')
        return [{ toolName: 'get_weather', input: { cityId: weatherCity.id } }];
      return [
        {
          toolName: 'search_cities',
          input: { name: kind === 'repeated' ? '杭州' : `城市${plans}` },
        },
      ];
    };

    const weather = createWeatherService(async () => {
      tools++;
      return Response.json({ results: [weatherCity] });
    });
    const result = await collect(createWeatherAgent(direct, plan, weather), {
      ...input,
      messages: [{ role: 'user', content: '杭州明天上午天气怎么样？' }],
    });
    assert.equal(finals, 0);
    assert.equal(plans, kind === 'repeated' ? 2 : kind === 'budget' ? 3 : 1);
    assert.equal(tools, kind === 'repeated' ? 1 : kind === 'budget' ? 3 : 0);
    assert.match(result.text, /未重复执行|达到上限|参数无效|城市选择/);
  }
});

test('额外额度不足、工具前授权失效和取消后的迟到结果均阻断后续出站', async () => {
  for (const kind of ['quota', 'guard', 'abort'] as const) {
    let models = 0,
      tools = 0,
      guards = 0;
    const controller = new AbortController();
    const reason = new Error('stopped');
    const model = createModels(
      config,
      async () => {
        models++;
        return googleToolResponse('search_cities', { name: '杭州' });
      },
      async () => {
        tools++;
        if (kind === 'abort') controller.abort(reason);
        return Response.json({ results: [weatherCity] });
      },
    );
    const hooks = {
      guard: async () => {
        if (kind === 'guard' && ++guards === 3) throw reason;
      },
      beforeRetry: async () => {
        if (kind === 'quota') throw reason;
      },
    };
    await assert.rejects(async () => {
      for await (const _ of model.generate(
        input,
        controller.signal,
        async () => {},
        hooks,
      )) {
      }
    });
    assert.equal(models, 1);
    assert.equal(tools, kind === 'guard' ? 0 : 1);
  }
});

test('503重试计入总预算，最多四次HTTP且留一次最终调用；429不重试且用量保持未知', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const limited of [false, true]) {
    let models = 0,
      reserves = 0;
    const model = createModels(
      config,
      async (url) => {
        models++;
        if (models === 1)
          return new Response(null, { status: limited ? 429 : 503 });
        return String(url).includes(':generateContent')
          ? googleToolResponse(
              models === 2 ? 'search_cities' : 'get_weather',
              models === 2 ? { name: '杭州' } : { cityId: weatherCity.id },
            )
          : googleTextResponse();
      },
      async (url) =>
        Response.json(
          String(url).includes('geocoding')
            ? { results: [weatherCity] }
            : forecastData(
                Date.parse(new Date().toISOString().slice(0, 13) + ':00:00Z'),
              ),
        ),
    );
    const hooks = {
      ...attempts,
      beforeRetry: async () => {
        reserves++;
      },
    };
    let usage: ModelUsage | undefined;

    const run = async () => {
      for await (const _ of model.generate(
        input,
        AbortSignal.timeout(7000),
        async (v) => {
          usage = v;
        },
        hooks,
      )) {
      }
    };

    if (limited) {
      await assert.rejects(run());
      assert.deepEqual(usage, { inputTokens: null, outputTokens: null });
    } else await run();
    assert.equal(models, limited ? 1 : 4);
    assert.equal(reserves, models - 1);
  }
});

test('穿衣自理和新的养育问题不触发天气，保留地点、时段和穿搭追问', () => {
  const route = (...questions: string[]) =>
    needsWeather({
      ...input,
      messages: questions.map((content) => ({ role: 'user', content })),
    });

  const dressing = '出门总等大人帮穿衣，送到门口又不肯分开怎么办？';
  const reading = '宝宝只拍书，或者反复翻同一页，怎么陪读？';
  const weather = '杭州天气怎么样？';
  assert.equal(route(dressing), false);
  assert.equal(route(dressing, reading), false);
  assert.equal(route(weather, reading), false);
  assert.equal(route(weather, '明天下午怎么陪读？'), false);
  assert.equal(route(weather, reading, '明天下午呢？'), false);
  assert.equal(route('户外游戏怎么引导轮流？'), false);
  for (const next of [
    '明天下午呢？',
    '成都市',
    '第2个',
    '候选编号 1815286',
    '小朋友出去玩怎么穿呢',
  ]) {
    assert.equal(route(weather, next), true, next);
  }
  assert.equal(route('今天适合带宝宝出门吗？'), true);
});

test('开关、普通聊天、危机优先与替身保持原路径，短天气追问可收集', async () => {
  assert.equal(readModelConfig({}).weatherEnabled, false);
  assert.throws(() => readModelConfig({ WEATHER_ENABLED: 'yes' }));
  assert.equal(
    needsWeather({
      ...input,
      messages: [{ role: 'user', content: '我想自杀，今天天气好吗？' }],
    }),
    false,
  );
  assert.equal(
    needsWeather({
      ...input,
      messages: [
        ...input.messages,
        { role: 'assistant', content: '之前的回答' },
        { role: 'user', content: '明天下午呢？' },
      ],
    }),
    true,
  );
  for (const value of [
    '怎么和孩子交流？',
    '我怕自己会伤害孩子，出门好吗？',
    '我现在很生气，担心自己会伤害孩子，今天天气怎么样？',
  ]) {
    let models = 0,
      tools = 0;
    const model = createModels(
      config,
      async () => {
        models++;
        return googleTextResponse();
      },
      async () => {
        tools++;
        throw new Error('unexpected weather');
      },
    );
    await collect(model, {
      ...input,
      messages: [{ role: 'user', content: value }],
    });
    assert.equal(models, 1);
    assert.equal(tools, 0);
  }
  let calls = 0;
  const disabledTools = createModels(
    { ...config, weatherEnabled: false },
    async () => {
      calls++;
      return googleTextResponse();
    },
  );
  await collect(disabledTools);
  assert.equal(calls, 1);
  const fixture = createModels(
    readModelConfig({ MODEL_MODE: 'fixture', WEATHER_ENABLED: 'true' }),
    async () => {
      throw new Error('替身不允许出站');
    },
  );
  await collect(fixture);
});
