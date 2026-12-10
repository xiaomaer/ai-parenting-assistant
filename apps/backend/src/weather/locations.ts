import type { City } from './schemas.js';

export function normalizedPlace(value: string) {
  return value
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/(?:自治州|地区|省|市|区|县)$/u, '');
}

export function matchingCities(cities: City[], name: string) {
  const [place, ...qualifiers] = name.split(',').map(normalizedPlace);
  let matches = cities.filter((city) =>
    qualifiers.every(
      (qualifier) =>
        !/\p{Script=Han}/u.test(qualifier) ||
        [city.admin1, city.admin2, city.admin3, city.admin4, city.country].some(
          (value) => value && normalizedPlace(value) === qualifier,
        ),
    ),
  );
  const exact = matches.filter((city) => normalizedPlace(city.name) === place);
  if (exact.length) matches = exact;
  return matches;
}

export function uniqueAdministrativeCity(cities: City[]) {
  if (
    cities.length < 2 ||
    new Set(cities.map((city) => city.country_code)).size !== 1
  )
    return cities;
  const centers = cities.filter(
    (city) =>
      /^PPL(?:C|A[2-4]?)$/.test(city.feature_code ?? '') &&
      [city.admin1, city.admin2, city.admin3, city.admin4].some(
        (value) =>
          value && normalizedPlace(value) === normalizedPlace(city.name),
      ),
  );
  return centers.length === 1 ? centers : cities;
}
