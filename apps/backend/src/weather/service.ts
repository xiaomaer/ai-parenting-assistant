import {
  cityResponse,
  forecastResponse,
  searchCitiesInput,
  weatherInput,
  type City,
} from './schemas.js';
import { matchingCities, uniqueAdministrativeCity } from './locations.js';

export class WeatherError extends Error {
  constructor(
    public readonly code: 'INVALID_INPUT' | 'UNAVAILABLE' | 'LIMITED',
  ) {
    super('天气查询未完成');
  }
}

export type Forecast = {
  kind: 'forecast';
  city: City;
  retrievedAt: string;
  sourceUpdatedAt: null;
  validFor: { start: string; end: string };
  source: 'https://open-meteo.com/';
  cached: boolean;
  hours: {
    time: string;
    temperature: number;
    apparentTemperature: number;
    windSpeed: number;
    precipitation: number;
    precipitationProbability: number;
  }[];
};

export function localHour(date: Date, timezone: string) {
  return (
    new Intl.DateTimeFormat('sv-SE', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .format(date)
      .replace(' ', 'T') + ':00'
  );
}

export function createWeatherService(
  transport: typeof fetch = globalThis.fetch,
  now = () => new Date(),
) {
  const cache = new Map<string, Forecast>();
  const counters = new Map<string, { window: string; count: number }>();

  async function request(url: URL, parentSignal: AbortSignal) {
    const date = now().toISOString();
    const windows = [
      ['minute', date.slice(0, 16), 60],
      ['hour', date.slice(0, 13), 500],
      ['day', date.slice(0, 10), 1000],
      ['month', date.slice(0, 7), 10000],
    ] as const;
    parentSignal.throwIfAborted();
    for (const [dimension, window, limit] of windows) {
      const prior = counters.get(dimension);
      if (prior?.window === window && prior.count >= limit)
        throw new WeatherError('LIMITED');
    }
    for (const [dimension, window] of windows) {
      const prior = counters.get(dimension);
      counters.set(dimension, {
        window,
        count: prior?.window === window ? prior.count + 1 : 1,
      });
    }
    const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(8000)]);
    try {
      const response = await transport(url, { signal, redirect: 'error' });
      signal.throwIfAborted();
      if (!response.ok) {
        await response.body?.cancel();
        throw new WeatherError(
          response.status === 429 ? 'LIMITED' : 'UNAVAILABLE',
        );
      }
      const reader = response.body?.getReader();
      if (!reader) throw new WeatherError('UNAVAILABLE');
      let size = 0;
      const chunks: Uint8Array[] = [];
      try {
        for (;;) {
          const part = await reader.read();
          signal.throwIfAborted();
          if (part.done) break;
          size += part.value.length;
          if (size > 65536) throw new WeatherError('UNAVAILABLE');
          chunks.push(part.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch (error) {
      parentSignal.throwIfAborted();
      if (error instanceof WeatherError) throw error;
      throw new WeatherError('UNAVAILABLE');
    }
  }

  return {
    async search(input: unknown, signal: AbortSignal): Promise<City[]> {
      const parsed = searchCitiesInput.safeParse(input);
      if (!parsed.success) throw new WeatherError('INVALID_INPUT');
      const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
      url.search = new URLSearchParams({
        name: parsed.data.name,
        language: 'zh',
        count: '10',
        ...(parsed.data.countryCode
          ? { countryCode: parsed.data.countryCode }
          : {}),
      }).toString();
      const result = cityResponse.safeParse(await request(url, signal));
      if (!result.success) throw new WeatherError('UNAVAILABLE');
      const cities = result.data.results ?? [];
      if (
        new Set(cities.map((city) => city.id)).size !== cities.length ||
        (parsed.data.countryCode &&
          cities.some((city) => city.country_code !== parsed.data.countryCode))
      )
        throw new WeatherError('UNAVAILABLE');
      const matches = matchingCities(cities, parsed.data.name);
      if (parsed.data.selectedCityId !== undefined) {
        const selected = matches.find(
          (city) => city.id === parsed.data.selectedCityId,
        );
        if (!selected) throw new WeatherError('INVALID_INPUT');
        return [selected];
      }
      return uniqueAdministrativeCity(matches);
    },
    async forecast(
      city: City,
      input: unknown,
      signal: AbortSignal,
    ): Promise<Forecast> {
      signal.throwIfAborted();
      const parsed = weatherInput.safeParse(input);
      if (!parsed.success || parsed.data.cityId !== city.id)
        throw new WeatherError('INVALID_INPUT');
      const current = localHour(now(), city.timezone);
      const {
        date = current.slice(0, 10),
        hour = Number(current.slice(11, 13)),
        hours,
      } = parsed.data;
      const start = `${date}T${String(hour).padStart(2, '0')}:00`;
      const wallTime = Date.parse(start + ':00Z');
      const lastDay =
        Date.parse(current.slice(0, 10) + 'T00:00:00Z') + 7 * 86400000;
      if (
        !Number.isFinite(wallTime) ||
        new Date(wallTime).toISOString().slice(0, 16) !== start ||
        start < current ||
        wallTime + hours * 3600000 > lastDay
      )
        throw new WeatherError('INVALID_INPUT');
      const key = JSON.stringify([
        city.id,
        city.latitude,
        city.longitude,
        city.timezone,
        start,
        hours,
      ]);
      const cached = cache.get(key);
      if (cached && now().getTime() - Date.parse(cached.retrievedAt) < 600000)
        return structuredClone({ ...cached, cached: true });
      cache.delete(key);
      const url = new URL('https://api.open-meteo.com/v1/forecast');
      url.search = new URLSearchParams({
        latitude: String(city.latitude),
        longitude: String(city.longitude),
        hourly:
          'temperature_2m,apparent_temperature,wind_speed_10m,precipitation,precipitation_probability',
        timezone: city.timezone,
        timeformat: 'unixtime',
        temperature_unit: 'celsius',
        wind_speed_unit: 'kmh',
        precipitation_unit: 'mm',
        start_hour: start,
        end_hour: new Date(wallTime + (hours - 1) * 3600000)
          .toISOString()
          .slice(0, 16),
      }).toString();
      const response = forecastResponse.safeParse(await request(url, signal));
      if (!response.success) throw new WeatherError('UNAVAILABLE');
      const data = response.data;
      if (
        data.timezone !== city.timezone ||
        Math.abs(data.latitude - city.latitude) > 0.5 ||
        Math.abs(data.longitude - city.longitude) > 0.5 ||
        Object.values(data.hourly).some((values) => values.length !== hours) ||
        localHour(new Date(data.hourly.time[0]! * 1000), city.timezone) !==
          start ||
        data.hourly.time.some(
          (time, i, times) => i > 0 && time !== times[i - 1]! + 3600,
        )
      )
        throw new WeatherError('UNAVAILABLE');
      const report: Forecast = {
        kind: 'forecast',
        city,
        retrievedAt: now().toISOString(),
        sourceUpdatedAt: null,
        validFor: {
          start: new Date(data.hourly.time[0]! * 1000).toISOString(),
          end: new Date((data.hourly.time.at(-1)! + 3600) * 1000).toISOString(),
        },
        source: 'https://open-meteo.com/',
        cached: false,
        hours: data.hourly.time.map((time, i) => ({
          time: new Date(time * 1000).toISOString(),
          temperature: data.hourly.temperature_2m[i]!,
          apparentTemperature: data.hourly.apparent_temperature[i]!,
          windSpeed: data.hourly.wind_speed_10m[i]!,
          precipitation: data.hourly.precipitation[i]!,
          precipitationProbability: data.hourly.precipitation_probability[i]!,
        })),
      };
      if (Date.parse(report.validFor.end) <= now().getTime())
        throw new WeatherError('UNAVAILABLE');
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(key, report);
      return structuredClone(report);
    },
  };
}

export type WeatherService = ReturnType<typeof createWeatherService>;
