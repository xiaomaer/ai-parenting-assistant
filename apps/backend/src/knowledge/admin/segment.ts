import type { Passage, SourceInput } from '@parenting/contracts';
import { headingAge, narrowAge } from './passage-age.js';
import { hash, sensitive } from './common.js';

export type Block = {
  text: string;
  path: string[];
  locator: Passage['locator'];
  reason?: string;
};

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
    const parts = [...path, block.text];
    const age = narrowAge(s.age, parts);
    const invalid = !age || age.minMonths > age.maxMonths;
    const review =
      s.review === 'pending' ||
      (s.review !== 'reviewed' &&
        sensitive.test([s.title, ...path, block.text].join('\n')));
    const reason =
      block.reason ||
      (invalid
        ? s.age || parts.some(headingAge)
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
  let section: string[] = [],
    path: string[] = [],
    start = 0;
  for (const [i, line] of lines.entries()) {
    const value = line.trim();
    const pos = start + Array.from(line.slice(0, line.indexOf(value))).length;
    start += Array.from(line).length + 1;
    if (!value) continue;
    if (/^(第.{1,10}[章节篇]|#{1,6}\s)/u.test(value) && value.length < 100) {
      const depth = value.match(/^#+/u)?.[0].length ?? 1;
      section = [...section];
      section.length = depth - 1;
      section.push(value);
      path = section;
      continue;
    }
    // 独占一行的分龄标题可跨段继承。冒号后的局部说明只限定本段。
    const ageHeading = headingAge(value);
    if (ageHeading) {
      path = /[:：].+/u.test(value) ? section : [...section, value];
    } else if (
      /^(?:一些有用资源|相关资源|参考资料|资源列表|延伸阅读|参考链接)[:：]?$/u.test(
        value,
      )
    ) {
      path = [...section];
    }
    const last = blocks.at(-1);
    const end = pos + Array.from(value).length;
    if (
      last &&
      last.path === path &&
      !ageHeading &&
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
