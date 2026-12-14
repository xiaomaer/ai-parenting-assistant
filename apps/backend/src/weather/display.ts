import type { City } from './schemas.js';
import type { Forecast } from './service.js';
import { normalizedPlace } from './locations.js';

export function cityLabel(city: City) {
  return [
    ...new Map(
      [
        city.name,
        city.admin1,
        city.admin2,
        city.admin3,
        city.admin4,
        city.country,
      ]
        .filter((value): value is string => !!value)
        .map((value) => [normalizedPlace(value), value]),
    ).values(),
  ].join('，');
}

export function cityCandidateLabel(city: City) {
  const kind =
    city.feature_code === 'PPLC'
      ? '国家首都'
      : /^PPLA/.test(city.feature_code ?? '')
        ? '行政中心'
        : /^PPL/.test(city.feature_code ?? '')
          ? '居民点'
          : '地点';
  return `${cityLabel(city)}（${kind}；候选编号 ${city.id}）`;
}

export function forecastMarkdown(report: Forecast) {
  const format = (value: string) =>
    new Intl.DateTimeFormat('zh-CN', {
      timeZone: report.city.timezone,
      dateStyle: 'short',
      timeStyle: 'short',
      hourCycle: 'h23',
    }).format(new Date(value));

  return (
    [
      `**天气预报 · ${cityLabel(report.city)}**`,
      `适用时段：${format(report.validFor.start)} 至 ${format(report.validFor.end)}（${report.city.timezone}）。`,
      ...report.hours.map(
        (hour) =>
          `${format(hour.time)}：气温 ${hour.temperature} °C，体感 ${hour.apparentTemperature} °C，风速 ${hour.windSpeed} km/h，降水 ${hour.precipitation} mm，降水概率 ${hour.precipitationProbability}%。`,
      ),
      `获取时间：${format(report.retrievedAt)}（${report.cached ? '十分钟内缓存' : '本次获取'}）；供应商更新时间：未知。`,
      '来源：Open-Meteo（https://open-meteo.com/） · 城市数据：GeoNames（https://www.geonames.org/） · CC BY 4.0（https://creativecommons.org/licenses/by/4.0/）。按上述地点坐标查询，不代表更细区县或现场实况；以下为一般信息。',
    ].join('\n\n') + '\n\n'
  );
}

export function forecastForModel(report: Forecast) {
  const format = (value: string) =>
    new Intl.DateTimeFormat('sv-SE', {
      timeZone: report.city.timezone,
      dateStyle: 'short',
      timeStyle: 'short',
      hourCycle: 'h23',
    }).format(new Date(value));

  return {
    ...report,
    retrievedAt: format(report.retrievedAt),
    validFor: {
      start: format(report.validFor.start),
      end: format(report.validFor.end),
    },
    hours: report.hours.map((hour) => ({ ...hour, time: format(hour.time) })),
    timeBasis: `所有时间均为城市当地时间 ${report.city.timezone}，不是UTC；数据类型为预报。`,
  };
}

export function clothingForecastBasis(report: Forecast) {
  const local = new Intl.DateTimeFormat('zh-CN', {
    timeZone: report.city.timezone,
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const range = (values: number[]) => {
    const min = Math.min(...values);
    const max = Math.max(...values);
    return min === max ? `${min}` : `${min}–${max}`;
  };

  const times = local.formatRange(
    new Date(report.validFor.start),
    new Date(report.validFor.end),
  );
  return (
    `\n\n**天气依据 · ${report.city.name}**（${times}，${report.city.timezone}）` +
    ` · 体感 ${range(report.hours.map((hour) => hour.apparentTemperature))} °C` +
    ` · 风速 ${range(report.hours.map((hour) => hour.windSpeed))} km/h` +
    ` · 降水概率 ${range(report.hours.map((hour) => hour.precipitationProbability))}%` +
    '\n\n[Open-Meteo](https://open-meteo.com/) · [GeoNames](https://www.geonames.org/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)' +
    ` · 获取 ${local.format(new Date(report.retrievedAt))}（${report.cached ? '缓存' : '本次获取'}，供应商更新未知）`
  );
}
