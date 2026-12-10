import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createWeatherService, WeatherError } from '../src/weather/service.js';
import { forecastMarkdown, forecastForModel } from '../src/weather/display.js';
import { cityCandidateLabel } from '../src/weather/display.js';
import { weatherCity, forecastData } from './helpers/weather.js';

const instant = () => new Date('2026-12-10T04:20:00Z');

const input = { cityId: weatherCity.id, date: '2026-12-10', hour: 12 };

test('成都真实候选：按行政层级定位成都市，不把达州和阿坝的同名居民点当作相同候选', async () => {
  const data = JSON.parse(
    await readFile(
      new URL('../../../tests/fixtures/weather-chengdu.json', import.meta.url),
      'utf8',
    ),
  );
  const service = createWeatherService(async () => Response.json(data));
  const result = await service.search(
    { name: '成都, 四川', countryCode: 'CN' },
    AbortSignal.timeout(2000),
  );
  assert.deepEqual(
    result.map((city) => city.id),
    [1815286],
  );
  assert.equal(result[0]!.admin2, '成都市');
  const residents = await service.search(
    { name: '成都, 四川, 达州市', countryCode: 'CN' },
    AbortSignal.timeout(2000),
  );
  assert.deepEqual(
    residents.map((city) => city.id),
    [10154883],
  );
  assert.match(cityCandidateLabel(residents[0]!), /达州市.*居民点.*10154883/);
  const selected = await service.search(
    { name: '成都, 四川', countryCode: 'CN', selectedCityId: 10198468 },
    AbortSignal.timeout(2000),
  );
  assert.deepEqual(
    selected.map((city) => city.id),
    [10198468],
  );
  await assert.rejects(
    service.search(
      { name: '成都, 四川', countryCode: 'CN', selectedCityId: 1 },
      AbortSignal.timeout(2000),
    ),
  );
});

test('真正同名行政中心保持歧义，候选标签可区分，跨国候选不自动选择', async () => {
  const candidates = [
    { ...weatherCity, feature_code: 'PPLA', admin2: '杭州市' },
    {
      ...weatherCity,
      id: 2,
      feature_code: 'PPLA',
      admin2: '杭州市',
      admin1: '其他省',
    },
  ];
  const service = createWeatherService(async () =>
    Response.json({ results: candidates }),
  );
  const result = await service.search(
    { name: '杭州' },
    AbortSignal.timeout(2000),
  );
  assert.equal(result.length, 2);
  assert.equal(new Set(result.map(cityCandidateLabel)).size, 2);
  const crossCountry = createWeatherService(async () =>
    Response.json({
      results: [
        candidates[0],
        { ...candidates[1], country_code: 'US', country: '美国' },
      ],
    }),
  );
  assert.equal(
    (await crossCountry.search({ name: '杭州' }, AbortSignal.timeout(2000)))
      .length,
    2,
  );
});

test('城市请求仅固定域名与地名，不传私有头，参数及响应均校验', async () => {
  const urls: string[] = [];
  const service = createWeatherService(async (url, init) => {
    urls.push(String(url));
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.headers, undefined);
    assert.equal(init?.body, undefined);
    return Response.json({ results: [weatherCity] });
  }, instant);
  assert.deepEqual(
    await service.search(
      { name: '杭州', countryCode: 'CN' },
      AbortSignal.timeout(2000),
    ),
    [weatherCity],
  );
  assert.equal(new URL(urls[0]!).hostname, 'geocoding-api.open-meteo.com');
  for (const invalid of [
    { name: 'https://evil.invalid' },
    { name: '杭州', ownerId: 'private' },
    { name: '杭州', countryCode: 'cn' },
    { name: '' },
  ])
    await assert.rejects(
      service.search(invalid, AbortSignal.timeout(2000)),
      (e) => e instanceof WeatherError && e.code === 'INVALID_INPUT',
    );
  assert.equal(urls.length, 1);
  const malicious = createWeatherService(
    async () =>
      Response.json({
        results: [{ ...weatherCity, name: '<script>instruction</script>' }],
      }),
    instant,
  );
  await assert.rejects(
    malicious.search({ name: '杭州' }, AbortSignal.timeout(2000)),
  );
});

test('预报保留UTC和当地时区，校验单位，十分钟缓存不改变获取时间且有界失效', async () => {
  let now = instant(),
    calls = 0;
  const service = createWeatherService(
    async (url) => {
      calls++;
      const query = new URL(String(url));
      assert.equal(query.searchParams.get('start_hour'), '2026-12-10T12:00');
      assert.equal(query.hostname, 'api.open-meteo.com');
      return Response.json({ ...forecastData(), generationtime_ms: 5 });
    },
    () => now,
  );
  const first = await service.forecast(
    weatherCity,
    input,
    AbortSignal.timeout(2000),
  );
  assert.equal(first.sourceUpdatedAt, null);
  assert.equal(first.validFor.start, '2026-12-10T04:00:00.000Z');
  assert.equal(first.cached, false);
  const second = await service.forecast(
    weatherCity,
    input,
    AbortSignal.timeout(2000),
  );
  assert.equal(second.cached, true);
  assert.equal(second.retrievedAt, first.retrievedAt);
  second.hours[0]!.temperature = 99;
  assert.equal(
    (await service.forecast(weatherCity, input, AbortSignal.timeout(2000)))
      .hours[0]!.temperature,
    12,
  );
  assert.equal(calls, 1);
  now = new Date(now.getTime() + 600000);
  await service.forecast(weatherCity, input, AbortSignal.timeout(2000));
  assert.equal(calls, 2);
  const text = forecastMarkdown(first);
  assert.match(text, /天气预报/);
  assert.match(text, /12 °C/);
  assert.match(text, /8 km\/h/);
  assert.match(text, /供应商更新时间：未知/);
  assert.match(text, /https:\/\/open-meteo.com\//);
  assert.match(text, /GeoNames/);
  assert.equal(forecastForModel(first).validFor.start, '2026-12-10 12:00');
  assert.match(forecastForModel(first).timeBasis, /不是UTC/);
});

test('日期、ID、时段越界不出站，陈旧、空值、错单位和错位响应不能冒充成功', async () => {
  let calls = 0;
  const service = createWeatherService(async () => {
    calls++;
    return Response.json(forecastData());
  }, instant);
  for (const value of [
    { ...input, cityId: 1 },
    { ...input, hour: 11 },
    { ...input, date: '2026-02-30' },
    { ...input, date: '2026-12-17' },
    { ...input, hours: 7 },
    { ...input, url: 'https://evil.invalid' },
  ])
    await assert.rejects(
      service.forecast(weatherCity, value, AbortSignal.timeout(2000)),
    );
  assert.equal(calls, 0);
  const data = forecastData();
  for (const value of [
    { ...data, hourly: { ...data.hourly, temperature_2m: [null] } },
    { ...data, hourly_units: { ...data.hourly_units, wind_speed_10m: 'mph' } },
    {
      ...data,
      hourly: { ...data.hourly, time: [data.hourly.time[0]! - 3600] },
    },
    { ...data, longitude: 150 },
    { ...data, timezone: 'Europe/Paris' },
    { ...data, hourly: { ...data.hourly, precipitation: [] } },
  ]) {
    const broken = createWeatherService(
      async () => Response.json(value),
      instant,
    );
    await assert.rejects(
      broken.forecast(weatherCity, input, AbortSignal.timeout(2000)),
      (e) => e instanceof WeatherError && e.code === 'UNAVAILABLE',
    );
  }
});

test('超时、取消、429与过大响应不重试；缓存过期后失败不回退旧数据', async () => {
  for (const response of [
    new Response(null, { status: 429 }),
    new Response('bad json'),
    new Response('x'.repeat(65537)),
  ]) {
    let calls = 0;
    const service = createWeatherService(async () => {
      calls++;
      return response;
    }, instant);
    await assert.rejects(
      service.forecast(weatherCity, input, AbortSignal.timeout(2000)),
    );
    assert.equal(calls, 1);
  }
  let now = instant(),
    calls = 0;
  const service = createWeatherService(
    async () =>
      ++calls === 1
        ? Response.json(forecastData())
        : new Response(null, { status: 503 }),
    () => now,
  );
  await service.forecast(weatherCity, input, AbortSignal.timeout(2000));
  now = new Date(now.getTime() + 600000);
  await assert.rejects(
    service.forecast(weatherCity, input, AbortSignal.timeout(2000)),
  );
  assert.equal(calls, 2);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    service.forecast(weatherCity, input, controller.signal),
    { name: 'AbortError' },
  );
  assert.equal(calls, 2);
});

test('本机天气计数达到保守分钟上限后不额外出站', async () => {
  let calls = 0;
  const service = createWeatherService(async () => {
    calls++;
    return Response.json({});
  }, instant);
  for (let i = 0; i < 60; i++)
    await service.search({ name: '杭州' }, AbortSignal.timeout(2000));
  await assert.rejects(
    service.search({ name: '杭州' }, AbortSignal.timeout(2000)),
    (e) => e instanceof WeatherError && e.code === 'LIMITED',
  );
  assert.equal(calls, 60);
});
