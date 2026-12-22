import assert from 'node:assert/strict';
import { z } from 'zod';

const verdict = z
  .object({
    alias: z.enum(['A', 'B']),
    decision: z.enum(['支持', '冲突', '未涵盖', '无法判定']),
    reason: z.enum([
      '匹配',
      '主体',
      '对象',
      '动作',
      '否定',
      '时序',
      '事件属性',
      '范围单位',
      '情境',
      '信息不足',
    ]),
    quote: z.union([z.literal(''), z.string().trim().min(1)]).optional(),
  })
  .strict();

class InvalidVerdict extends Error {}

export function invalidReason(error: unknown) {
  if (error instanceof InvalidVerdict) return error.message;
  if (error instanceof SyntaxError) return 'JSON 格式';
  return '未知校验错误';
}

export function locateVerdicts(
  text: string,
  passages: Record<'A' | 'B', string>,
) {
  const json = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/u, '$1');
  const data: unknown = JSON.parse(json);
  if (!Array.isArray(data)) throw new InvalidVerdict('顶层非数组');
  if (data.length !== 2)
    throw new InvalidVerdict(data.length < 2 ? '条目数量不足' : '条目数量过多');
  const errors: string[] = [];
  const items = data.flatMap((entry: unknown, index) => {
    const result = verdict.safeParse(entry);
    if (result.success) return [result.data];
    const causes = result.error.issues.map((issue) => {
      if (issue.code === 'unrecognized_keys') return '额外字段';
      const field = issue.path[0];
      if (typeof field !== 'string' || !Object.hasOwn(verdict.shape, field))
        return '非对象';
      const value = (entry as Record<string, unknown>)[field];
      if (value === undefined) return field + ' 缺失';
      if (value === null) return field + ' 为 null';
      if (typeof value !== 'string') return field + ' 类型错误';
      return field === 'quote' ? 'quote 纯空白' : field + ' 枚举越界';
    });
    errors.push('第' + (index + 1) + '项 ' + causes.join('、'));
    return [];
  });
  if (errors.length) throw new InvalidVerdict(errors.join('，'));
  if (items[0]!.alias === items[1]!.alias) throw new InvalidVerdict('重复别名');
  return items.map(({ alias, decision, reason, quote }) => {
    if ((decision === '支持') !== (reason === '匹配'))
      throw new InvalidVerdict('结论与原因不一致');
    if (quote === undefined || quote === '') {
      if (decision !== '未涵盖') throw new InvalidVerdict('缺少必要引文');
      return {
        alias,
        decision,
        reason,
        quoteState: quote === undefined ? 'absent' : 'empty',
      };
    }
    const body = passages[alias];
    const start = body.indexOf(quote);
    if (
      start < 0 ||
      body.lastIndexOf(quote) !== start ||
      !/[\p{L}\d]/u.test(quote)
    )
      throw new InvalidVerdict('引文无法定位');
    return { alias, decision, reason, start, end: start + quote.length };
  });
}

export function verifySavedVerdicts(
  items: ReturnType<typeof locateVerdicts>,
  passages: Record<'A' | 'B', string>,
) {
  const restored = items.map(
    ({ start, end, alias, decision, reason, quoteState }) => ({
      alias,
      decision,
      reason,
      quote:
        quoteState === 'absent'
          ? undefined
          : quoteState === 'empty'
            ? ''
            : passages[alias].slice(start, end),
    }),
  );
  assert.deepEqual(locateVerdicts(JSON.stringify(restored), passages), items);
}
