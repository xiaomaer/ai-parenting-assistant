import { getChatInputNotices } from '@parenting/contracts';
import type {
  ChatModelInput,
  ModelAdapter,
  ModelUsage,
} from '../models/models.js';
import {
  searchCitiesInput,
  weatherInput,
  type City,
} from '../weather/schemas.js';
import { WeatherError, type WeatherService } from '../weather/service.js';
import {
  cityCandidateLabel,
  forecastMarkdown,
  forecastForModel,
} from '../weather/display.js';
import { weatherRangeNotice } from '../weather/request-scope.js';

export type Observation = { tool: string; input: unknown; result: unknown };
export type PlanStep = (
  input: ChatModelInput,
  observations: Observation[],
  signal: AbortSignal,
  onUsage: (usage: ModelUsage) => Promise<void>,
  attempts: NonNullable<Parameters<ModelAdapter['generate']>[3]>,
) => Promise<{ toolName: string; input: unknown }[]>;

export function needsWeather(input: ChatModelInput) {
  const latest = input.messages.at(-1)?.content ?? '';
  if (getChatInputNotices(latest).some((notice) => notice.kind === 'safety'))
    return false;
  const weather =
    /天气|气温|体感|风速|降[水雨雪]|下[雨雪]|穿衣|怎么穿|穿什么|出门|户外|冷不冷|热不热|weather|forecast/i;
  return (
    weather.test(latest) ||
    (latest.length <= 80 &&
      input.messages
        .slice(-4)
        .some(
          (message) => message.role === 'user' && weather.test(message.content),
        ))
  );
}

export function createWeatherAgent(
  direct: ModelAdapter,
  plan: PlanStep,
  weather: WeatherService,
): ModelAdapter {
  return {
    async *generate(input, signal, onUsage, attempts) {
      if (
        typeof input === 'string' ||
        input.knowledgeStatus ||
        input.knowledge?.length ||
        !needsWeather(input)
      ) {
        yield* direct.generate(input, signal, onUsage, attempts);
        return;
      }
      // 额外调用必须有服务端额度与权限钩子，不允许脱离 run 静默出站。
      if (!attempts?.guard) throw new Error('工具循环缺少运行授权');
      const latest = input.messages.at(-1)?.content ?? '';
      const rangeNotice = weatherRangeNotice(latest);
      if (rangeNotice) {
        await attempts.guard();
        signal.throwIfAborted();
        yield { delta: rangeNotice };
        await onUsage({ inputTokens: 0, outputTokens: 0 });
        return;
      }
      let requests = 0;
      const usage: ModelUsage = { inputTokens: 0, outputTokens: 0 };

      const recordUsage = async (value: ModelUsage) => {
        for (const key of ['inputTokens', 'outputTokens'] as const)
          usage[key] =
            usage[key] === null || value[key] === null
              ? null
              : usage[key] + value[key];
      };

      const request = async (final: boolean) => {
        signal.throwIfAborted();
        if (requests >= (final ? 4 : 3))
          throw new Error('本轮模型调用预算已到达');
        await attempts.guard!();
        if (requests > 0) await attempts.beforeRetry();
        signal.throwIfAborted();
        requests++;
      };

      const observations: Observation[] = [];
      const seen = new Set<string>();
      let cities: City[] = [];
      let prefix = '';
      let limit = '';
      let hasForecast = false;
      try {
        collection: while (requests < 3 && seen.size < 4) {
          await request(false);
          const calls = await plan(input, observations, signal, recordUsage, {
            ...attempts,
            beforeRetry: () => request(false),
          });
          signal.throwIfAborted();
          if (!calls.length) break;
          for (const call of calls) {
            const schema =
              call.toolName === 'search_cities'
                ? searchCitiesInput
                : call.toolName === 'get_weather'
                  ? weatherInput
                  : null;
            const parsed = schema?.safeParse(call.input);
            if (!parsed?.success) {
              limit =
                '工具请求参数无效，本轮未继续查询；请补充城市及出门时间。';
              break collection;
            }
            const key = JSON.stringify([call.toolName, parsed.data]);
            if (seen.has(key) || seen.size >= 4) {
              limit =
                '本轮天气收集已停止，未重复执行相同查询；如需其他时段，请继续补充。';
              break collection;
            }
            await attempts.guard!();
            signal.throwIfAborted();
            seen.add(key);
            try {
              if (call.toolName === 'search_cities') {
                const selection = searchCitiesInput.parse(
                  parsed.data,
                ).selectedCityId;
                if (
                  selection !== undefined &&
                  !new RegExp(`\\b${selection}\\b`).test(latest)
                )
                  throw new WeatherError('INVALID_INPUT');
                cities = attempts.activity
                  ? await attempts.activity.run(
                      'search_cities',
                      () => weather.search(parsed.data, signal),
                      (value) => ({
                        status:
                          value.length === 1
                            ? 'succeeded'
                            : value.length
                              ? 'needs_input'
                              : 'empty',
                        summary:
                          value.length === 1
                            ? '已确认查询城市'
                            : '请补充城市行政区',
                      }),
                    )
                  : await weather.search(parsed.data, signal);
                observations.push({
                  tool: call.toolName,
                  input: parsed.data,
                  result: cities,
                });
                if (cities.length !== 1) {
                  prefix = cities.length
                    ? `仍有多个匹配地点，请补充上级行政区，或回复候选编号：\n\n${cities.map(cityCandidateLabel).join('；\n\n')}。本轮尚未查询天气。\n\n`
                    : '未找到匹配城市，请补充城市、省 / 州及国家。本轮尚未查询天气。\n\n';
                  break collection;
                }
              } else {
                if (
                  cities.length !== 1 ||
                  cities[0]!.id !== weatherInput.parse(parsed.data).cityId
                )
                  throw new WeatherError('INVALID_INPUT');

                const forecast = () =>
                  weather.forecast(cities[0]!, parsed.data, signal);

                const report = attempts.activity
                  ? await attempts.activity.run(
                      'get_weather',
                      forecast,
                      (value) => ({
                        summary: value.cached
                          ? '使用有效缓存，获取时间见预报'
                          : '已取得目标时段预报',
                      }),
                    )
                  : await forecast();
                observations.push({
                  tool: call.toolName,
                  input: parsed.data,
                  result: forecastForModel(report),
                });
                prefix = forecastMarkdown(report);
                hasForecast = true;
                // 一轮只需一个有界时段，已获得天气后直接进入真实最终生成。
                break collection;
              }
            } catch (error) {
              signal.throwIfAborted();
              if (!(error instanceof WeatherError)) throw error;
              observations.push({
                tool: call.toolName,
                input: parsed.data,
                result: { error: error.code },
              });
              prefix =
                error.code === 'INVALID_INPUT'
                  ? '城市选择或时间参数不符合当前查询范围，本轮未取得天气预报。请使用返回的候选编号，以及未来七天内连续 1–6 小时的时段。\n\n'
                  : error.code === 'LIMITED'
                    ? '天气服务额度受限，本轮未取得有效预报。请稍后重试，或手动补充现场气温、风雨和室内外环境。\n\n'
                    : '天气查询暂未完成，本轮未取得有效天气预报。你可以稍后重试，或手动补充现场气温、风雨和室内外环境。\n\n';
              break collection;
            }
          }
        }
        if (!prefix && observations.length)
          limit ||=
            '本轮天气收集达到上限，尚未取得预报；请补充城市和出门时间。';
        if (!prefix && !limit)
          limit =
            '本轮未取得天气预报；如需实际查询，请补充城市、省 / 州及出门时间。';
        if (hasForecast) await request(true);
        else await attempts.guard();
        signal.throwIfAborted();
        // 固定事实整段展示，不制造工具结果逐字生成的假象。
        const notice = prefix + (limit ? limit + '\n\n' : '');
        for (let offset = 0; offset < notice.length; offset += 2000)
          yield { delta: notice.slice(offset, offset + 2000) };
        if (!hasForecast) return;
        yield* direct.generate(
          {
            ...input,
            weatherContext: JSON.stringify({
              observations,
              limitation: limit,
              factsAlreadyDisplayed: !!prefix,
            }),
          },
          signal,
          recordUsage,
          { ...attempts, beforeRetry: () => request(true) },
        );
      } finally {
        await onUsage(usage);
      }
    },
  };
}
