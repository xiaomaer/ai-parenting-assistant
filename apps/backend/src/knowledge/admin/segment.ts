import type { Passage, RangeMonths, SourceInput } from '@parenting/contracts';
import { hash, sensitive } from './common.js';

export type Block = {
  text: string;
  path: string[];
  locator: Passage['locator'];
  reason?: string;
};
const range =
  /(?<![\d.])(\d{1,3})\s*(个?月龄?|岁)?\s*(?:至|到|[-~—–～])\s*(\d{1,3})\s*(个?月龄?|岁)/gu;

function intersect(age: RangeMonths | null, text: string) {
  for (const match of text.matchAll(range)) {
    const scale = match[4] === '岁' ? 12 : 1;
    const lower = (match[2] ?? match[4]) === '岁' ? 12 : 1;
    age = {
      minMonths: Math.max(age?.minMonths ?? 0, Number(match[1]) * lower),
      maxMonths: Math.min(age?.maxMonths ?? 72, Number(match[3]) * scale),
    };
  }
  return age;
}

export function segment(
  blocks: Block[],
  s: SourceInput,
  sourceId: string,
  digest: string,
  rerank: boolean,
) {
  const result: Passage[] = [];
  for (const block of blocks) {
    const path = block.path.filter(Boolean);
    const age = intersect(s.age, [...path, block.text].join('\n'));
    const invalid = !age || age.minMonths > age.maxMonths;
    const review =
      s.review === 'pending' ||
      (s.review !== 'reviewed' &&
        sensitive.test([s.title, ...path, block.text].join('\n')));
    const reason =
      block.reason ||
      (invalid
        ? age
          ? '适龄范围冲突'
          : '缺少适龄依据'
        : review
          ? '需要专业复核'
          : s.purpose === 'internal'
            ? '仅内部查阅'
            : '');
    const qa =
      !reason &&
      ['qa', 'both'].includes(s.purpose) &&
      s.embedding &&
      s.generation &&
      (!rerank || s.rerank);
    const creative = !reason && ['create', 'both'].includes(s.purpose);
    const chars = Array.from(block.text.trim());
    const conditional =
      chars.length > 800 &&
      /除非|仅当|但是|例外|前提|如果|否则|注意事项/u.test(block.text);
    let start = 0;
    while (start < chars.length) {
      let end = chars.length,
        broken = false;
      if (end - start > 800) {
        end = start + 600;
        while (end > start + 400 && !/[。！？.!?\n]/u.test(chars[end - 1]!))
          end--;
        if (end === start + 400) {
          end = start + 600;
          while (end < start + 800 && !/[。！？.!?\n]/u.test(chars[end - 1]!))
            end++;
          broken = !/[。！？.!?\n]/u.test(chars[end - 1]!);
        }
      }
      const text = chars.slice(start, end).join('');
      const unsafe =
        broken ||
        (start > 0 && !/[。！？.!?\n]/u.test(chars[start - 1]!)) ||
        conditional;
      const ordinal = result.length;
      result.push({
        id: hash(JSON.stringify([sourceId, digest, ordinal, text])),
        sourceId,
        ordinal,
        path,
        text,
        age: invalid ? null : age,
        locator: {
          ...block.locator,
          start: block.locator.start + start,
          end: block.locator.start + end,
        },
        reason: unsafe
          ? '长段条件可能不完整'
          : reason || (!qa && !creative ? '缺少远程处理许可' : ''),
        qa: qa && !unsafe,
        creative: creative && !unsafe,
      });
      start = end;
      if (!unsafe && end < chars.length) {
        for (let pos = end - 80; pos < end; pos++) {
          if (/[。！？.!?\n]/u.test(chars[pos - 1]!)) {
            start = pos;
            break;
          }
        }
      }
    }
  }
  return result;
}

export function paragraphs(text: string) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let path: string[] = [],
    start = 0;
  for (const [i, line] of lines.entries()) {
    const value = line.trim();
    const pos = start + Array.from(line.slice(0, line.indexOf(value))).length;
    start += Array.from(line).length + 1;
    if (!value) continue;
    if (/^(第.{1,10}[章节篇]|#{1,6}\s)/u.test(value) && value.length < 100) {
      const depth = value.match(/^#+/u)?.[0].length ?? 1;
      path = [...path];
      path.length = depth - 1;
      path.push(value);
      continue;
    }
    const last = blocks.at(-1);
    const end = pos + Array.from(value).length;
    if (
      last &&
      last.path === path &&
      lines[i - 1]?.trim() &&
      last.locator.end === pos - 1
    ) {
      last.text += '\n' + value;
      last.locator.end = end;
      last.locator.label =
        last.locator.label.split('–')[0] + '–' + (i + 1) + ' 行';
    } else
      blocks.push({
        text: value,
        path,
        locator: {
          label: '第 ' + (i + 1) + ' 行 · 段落 ' + (blocks.length + 1),
          start: pos,
          end,
        },
      });
  }
  return blocks;
}
