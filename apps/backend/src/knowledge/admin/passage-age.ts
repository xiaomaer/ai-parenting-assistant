import type { RangeMonths } from '@parenting/contracts';

// 只把独立标题或冒号前的年龄段当作适用条件，避免把举例和时长当作限制。
const heading =
  /^(?:#{1,6}\s+)?(初生|新生儿|\d{1,3}|[零一二两三四五六七八九十]{1,3})\s*(个?月龄?|岁)?\s*(?:至|到|[-~—–])\s*(\d{1,3}|[零一二两三四五六七八九十]{1,3})\s*(个?月龄?|岁)大?[ \t]*(?=:|$)/u;

export function numberOf(value: string) {
  if (value === '初生' || value === '新生儿') return 0;
  if (/^\d+$/u.test(value)) return Number(value);
  const digits = '零一二三四五六七八九';
  const n = value.replaceAll('两', '二');
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/u.test(n)) {
    const [tens, ones] = n.split('十');
    return (
      (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0)
    );
  }
  return n.length === 1 ? digits.indexOf(n) : NaN;
}

// “约”只为自动选片设保守下限，不把正文里的发育描述当作章节。
const starting =
  /^(?:#{1,6}\s+)?(?:约从|从约|约|从)?\s*(\d{1,3}|[零一二两三四五六七八九十]{1,3})\s*(个?月龄?|岁半?)\s*(?:开始|起|以后|及以上|以上)\s*(?=:|$)/u;

export function headingAge(part: string): RangeMonths | null {
  const line = part.split('\n', 1)[0]!.trim().normalize('NFKC');
  const m = heading.exec(line);
  if (m)
    return {
      minMonths: numberOf(m[1]!) * ((m[2] ?? m[4]) === '岁' ? 12 : 1),
      maxMonths: numberOf(m[3]!) * (m[4] === '岁' ? 12 : 1),
    };
  const half = /^(?:#{1,6}\s+)?(\d|[零一二两三四五六])岁半(?=:|$)/u.exec(line);
  if (half) {
    const months = numberOf(half[1]!) * 12 + 6;
    return { minMonths: months, maxMonths: months };
  }
  const start = starting.exec(line);
  if (!start) return null;
  const unit = start[2]!;
  return {
    minMonths:
      numberOf(start[1]!) * (unit.startsWith('岁') ? 12 : 1) +
      (unit === '岁半' ? 6 : 0),
    maxMonths: 72,
  };
}

export function narrowAge(age: RangeMonths | null, parts: string[]) {
  for (const part of parts) {
    const range = headingAge(part);
    if (!range) continue;
    age = {
      minMonths: Math.max(age?.minMonths ?? 0, range.minMonths),
      maxMonths: Math.min(age?.maxMonths ?? 72, range.maxMonths),
    };
    if (!(age.minMonths <= age.maxMonths)) return null;
  }
  return age;
}
