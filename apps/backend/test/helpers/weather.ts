import type { City } from '../../src/weather/schemas.js';

export const weatherCity: City = {
  id: 1790630,
  name: '杭州',
  admin1: '浙江',
  country: '中国',
  country_code: 'CN',
  latitude: 30.29,
  longitude: 120.16,
  timezone: 'Asia/Shanghai',
};

export function forecastData(
  start = Date.parse('2026-12-10T04:00:00Z'),
  count = 1,
) {
  return {
    latitude: weatherCity.latitude,
    longitude: weatherCity.longitude,
    timezone: weatherCity.timezone,
    hourly_units: {
      time: 'unixtime',
      temperature_2m: '°C',
      apparent_temperature: '°C',
      wind_speed_10m: 'km/h',
      precipitation: 'mm',
      precipitation_probability: '%',
    },
    hourly: {
      time: Array.from({ length: count }, (_, i) => start / 1000 + i * 3600),
      temperature_2m: Array(count).fill(12),
      apparent_temperature: Array(count).fill(10),
      wind_speed_10m: Array(count).fill(8),
      precipitation: Array(count).fill(0),
      precipitation_probability: Array(count).fill(20),
    },
  };
}

export function googleToolResponse(name: string, args: object) {
  return Response.json({
    candidates: [
      {
        index: 0,
        content: { role: 'model', parts: [{ functionCall: { name, args } }] },
        finishReason: 'STOP',
      },
    ],
    usageMetadata: {
      promptTokenCount: 10,
      candidatesTokenCount: 5,
      totalTokenCount: 15,
    },
  });
}

export function googleTextResponse(
  text = '请结合现场风雨和活动情况调整，留意孩子的感受。',
) {
  return new Response(
    `data: ${JSON.stringify({
      candidates: [
        {
          index: 0,
          content: {
            role: 'model',
            parts: [{ text }],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: {
        promptTokenCount: 20,
        candidatesTokenCount: 10,
        totalTokenCount: 30,
      },
    })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  );
}
