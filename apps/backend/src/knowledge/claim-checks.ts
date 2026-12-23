import { supportsFactClaim } from './fact-evidence.js';
import type { AnswerCitation } from '@parenting/contracts';
import {
  contradictsSource,
  supportedEffects,
  losesBedtimeExample,
} from './claim-semantics.js';

type Source = { id: string; text: string; missing?: string[] };

function compact(value: string) {
  return value.normalize('NFKC').replace(/[\s*_\u200b]/gu, '');
}

function chineseNumber(value: string) {
  const digits = '零一二三四五六七八九';
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
  let sum = 0,
    part = '';
  for (const c of value.replaceAll('两', '二').replaceAll('〇', '零')) {
    const unit = units[c];
    if (unit) {
      sum += (part ? Number(part) : 1) * unit;
      part = '';
    } else part += digits.indexOf(c);
  }
  return String(sum + Number(part));
}

// 完整量值作比较，范围端点不单独作为建议。排除“下一次”等顺序词。
export function quantities(text: string) {
  const normalized = compact(text.replace(/^[ \t]*\d+[.、)]\s+/gmu, ''))
    .replace(/(?:上|下|这|那|前|后|每)一次/gu, '')
    .replace(/百分之([零〇一二两三四五六七八九十百\d]+)/gu, '$1%')
    .replace(/[零〇一二两三四五六七八九十百千]+/gu, chineseNumber)
    .replace(/半(?=小时|分钟)/gu, '0.5')
    .replace(/(?:个小时|钟头)/gu, '小时')
    .replace(/秒钟/gu, '秒')
    .replace(/[–—~至到]/gu, '-')
    .replace(
      /(?<!\d)(\d+(?:\.\d+)?)(分钟|小时|秒|天|周|次|遍|厘米|毫米|公里|米|%)-(\d+(?:\.\d+)?)\2/gu,
      '$1-$3$2',
    );
  return (
    normalized.match(
      /(?<![\d.])\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?(?:分钟|小时|秒|天|周|次|遍|厘米|毫米|公里|米|%)/gu,
    ) ?? []
  );
}

const quotes =
  /“[^“”\n]+”|「[^「」\n]+」|『[^『』\n]+』|"[^"\n]+"|‘[^‘’\n]+’/gu;

// 引号里的句号不能截断整段话术。偏移基于原始 UTF-16 正文。
function lastSentence(text: string) {
  const masked = text
    .replace(quotes, (q) => 'x'.repeat(q.length))
    .replace(/[\s。！？!?]+$/u, '');
  let start = masked.length;
  while (start > 0 && !'。！？!?\n'.includes(masked[start - 1]!)) start--;
  return text.slice(start);
}

export function supportedDetails(
  text: string,
  citations: readonly AnswerCitation[],
  chunks: readonly Source[],
) {
  return detailIssue(text, citations, chunks) === undefined;
}

export function detailIssue(
  text: string,
  citations: readonly AnswerCitation[],
  chunks: readonly Source[],
) {
  return detailFailure(text, citations, chunks)?.reason;
}

type FailedCheck = 'fact' | 'effect' | 'quantity' | 'quote' | 'example';

export function detailFailure(
  text: string,
  citations: readonly AnswerCitation[],
  chunks: readonly Source[],
) {
  if (!chunks.length) return;
  const sources = new Map(
    chunks.map((c) => [
      c.id,
      {
        raw: c.text,
        missing: c.missing,
        body: compact(c.text),
        prose: compact(c.text.replace(quotes, '。')),
        values: new Set(quantities(c.text)),
      },
    ]),
  );
  const all = new Set(
    [...sources.values()].flatMap((source) => [...source.values]),
  );
  // 未附引用的句子和通用建议也不能增加资料没有的具体量值。
  if (quantities(text).some((value) => !all.has(value)))
    return { reason: '回答包含资料没有的量值', diagnostic: undefined } as const;
  let offset = 0;
  for (let i = 0; i < citations.length; i++) {
    const citation = i + 1;
    const first = citations[i]!;
    const sentence = lastSentence(text.slice(offset, first.start));
    const prose = compact(sentence.replace(quotes, '。'));
    const values = quantities(sentence);
    const words = (sentence.match(quotes) ?? []).map((q) =>
      compact(q.slice(1, -1)).replace(/[。.!?]+$/u, ''),
    );
    const ids = [first.referenceId];
    offset = first.end;
    while (
      i + 1 < citations.length &&
      !text.slice(offset, citations[i + 1]!.start).trim()
    ) {
      const next = citations[++i]!;
      ids.push(next.referenceId);
      offset = next.end;
    }
    // 任一实际引用与动作冲突时，无关的并列引用不能抵消冲突。
    const failures: FailedCheck[] = [];
    for (const id of ids) {
      const source = sources.get(id);
      if (!source || contradictsSource(prose, source.prose))
        return {
          reason: '回答与所引资料的条件或动作冲突',
          diagnostic: undefined,
        } as const;
      if (losesBedtimeExample(prose, source.prose))
        return {
          reason: '晚间常规中的具体安排是示例，请保留“例如”或省略该例子',
          diagnostic: { citation, failures: ['example'] },
        } as const;
      if (!supportsFactClaim(prose, source.raw, source.missing))
        failures.push('fact');
      else if (!supportedEffects(prose, source.prose)) failures.push('effect');
      else if (!values.every((v) => source.values.has(v)))
        failures.push('quantity');
      else if (!words.every((w) => source.body.includes(w)))
        failures.push('quote');
    }
    // 只记标记序号与各来源首项失败类别，不记录问题、引语或来源标识。
    if (failures.length === ids.length)
      return {
        reason: '所引资料未完整支持效果、量值或话术',
        diagnostic: { citation, failures },
      } as const;
  }
}
