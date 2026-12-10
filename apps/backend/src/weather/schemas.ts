import { z } from 'zod';

const placeName = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[\p{L}\p{M}\p{N} .,'’()/-]+$/u);
export const searchCitiesInput = z
  .object({
    name: placeName,
    countryCode: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    selectedCityId: z.number().int().positive().optional(),
  })
  .strict();
export const weatherInput = z
  .object({
    cityId: z.number().int().positive(),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    hour: z.number().int().min(0).max(23).optional(),
    hours: z.number().int().min(1).max(6).default(1),
  })
  .strict();
const city = z.object({
  id: z.number().int().positive(),
  name: placeName,
  admin1: placeName.optional(),
  admin2: placeName.optional(),
  admin3: placeName.optional(),
  admin4: placeName.optional(),
  feature_code: z
    .string()
    .regex(/^[A-Z][A-Z0-9]{1,9}$/)
    .optional(),
  country: placeName,
  country_code: z.string().regex(/^[A-Z]{2}$/),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timezone: z
    .string()
    .max(80)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }),
});
export const cityResponse = z.object({
  results: z.array(city).max(10).optional(),
});
export type City = z.infer<typeof city>;
export const forecastResponse = z.object({
  latitude: z.number(),
  longitude: z.number(),
  timezone: z.string(),
  hourly_units: z.object({
    time: z.literal('unixtime'),
    temperature_2m: z.literal('°C'),
    apparent_temperature: z.literal('°C'),
    wind_speed_10m: z.literal('km/h'),
    precipitation: z.literal('mm'),
    precipitation_probability: z.literal('%'),
  }),
  hourly: z.object({
    time: z.array(z.number().int().positive()).min(1).max(6),
    temperature_2m: z.array(z.number().min(-100).max(70)).min(1).max(6),
    apparent_temperature: z.array(z.number().min(-120).max(90)).min(1).max(6),
    wind_speed_10m: z.array(z.number().min(0).max(500)).min(1).max(6),
    precipitation: z.array(z.number().min(0).max(1000)).min(1).max(6),
    precipitation_probability: z
      .array(z.number().min(0).max(100))
      .min(1)
      .max(6),
  }),
});
