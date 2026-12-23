import type {
  finalAnswerIssue,
  publicationIssue,
} from '../knowledge/publication.js';
import type { detailFailure } from '../knowledge/claim-checks.js';

type MissingCitation = {
  sentence: number;
  matches: number;
  boundary: 'start' | 'inline' | 'line' | 'paragraph';
  label: 'current' | 'earlier' | 'absent';
  quoted: boolean;
};
type DetailFailure = NonNullable<ReturnType<typeof detailFailure>>;

export class CitationIssue extends Error {
  constructor(
    reason:
      | '只保留有引用的资料原句，不另写建议'
      | '请只提供一段切合问题的建议，不复述资料或添加引用'
      | '引用不属于本轮资料'
      | '引用标记未闭合'
      | '缺标句没有唯一完整依据'
      | NonNullable<ReturnType<typeof finalAnswerIssue>>
      | NonNullable<ReturnType<typeof publicationIssue>>
      | DetailFailure['reason'],
    readonly diagnostic?: MissingCitation | DetailFailure['diagnostic'],
  ) {
    super(reason);
  }
}

export class PublicationIssue extends CitationIssue {}

const closing = new Map([
  ['“', '”'],
  ['‘', '’'],
  ['「', '」'],
  ['『', '』'],
  ['"', '"'],
]);

// 原文和流式输出共用断句规则。引语内的标点不是外层句界。
class SentenceBoundary {
  private quotes: string[] = [];

  ends(char: string, breakOnNewline = false) {
    if (this.quotes.at(-1) === char) this.quotes.pop();
    else {
      const end = closing.get(char);
      if (end) this.quotes.push(end);
    }
    return (
      !this.quotes.length &&
      (/[。！？!?]/u.test(char) || (breakOnNewline && char === '\n'))
    );
  }
}

function statements(source: string) {
  const boundary = new SentenceBoundary();
  const result: string[] = [];
  let line = '';
  for (const char of source) {
    line += char;
    if (boundary.ends(char)) {
      if (line.trim()) result.push(line.trim());
      line = '';
    }
  }
  if (line.trim()) result.push(line.trim());
  return result;
}

// 原文换行可能只是排版，不能据此截断条件。允许末尾省略句号、相邻句用逗号连接。
function supports(lines: string[], sentence: string) {
  return lines.some((_, index) => {
    let rest = sentence;
    for (let i = index; i < lines.length; i++) {
      const line = lines[i]!;
      if (line === rest || line === rest + '。' || line + '。' === rest)
        return true;
      if (!line.endsWith('。') || !rest.startsWith(line.slice(0, -1) + '，'))
        return false;
      rest = rest.slice(line.length);
    }
    return false;
  });
}

const gap =
  /^(?:本轮|现有|所给|这些)?资料(?:中|里)?(?:没有|未|并未|并没有)(?:明确)?(?:说明|提及|提到|提供|给出|写明|涉及|规定)[^，,；;：:。！？!?]*[。！？!?]?$/u;

export class CitationCoverage {
  private readonly sources: string[][];
  private boundary = new SentenceBoundary();
  private sentence = '';
  private ended = false;
  private spaces = '';
  private sentenceNumber = 0;
  private missing?: MissingCitation;
  private lastWasGap = false;

  constructor(sources: readonly string[]) {
    this.sources = sources.map(statements);
  }

  // 立即发送正文。只暂存句间空白，等下一段文字或显式引用确定是否补标。
  write(text: string, emit: (part: string) => void, complete: () => void) {
    let chunk = '';
    for (const char of text) {
      if (this.ended && /\s/u.test(char)) {
        this.spaces += char;
        continue;
      }
      if (this.ended) {
        emit(chunk);
        chunk = '';
        complete();
      }
      this.ended = this.boundary.ends(char, true);
      if (this.ended && char === '\n') this.spaces += char;
      else {
        this.sentence += char;
        chunk += char;
      }
    }
    emit(chunk);
  }

  finish(
    emit: (part: string) => void,
    text: string,
    cite?: (index: number) => void,
  ) {
    const sentence = this.sentence.trim();
    const meaningful = sentence && !/^[。！？!?]+$/u.test(sentence);
    // 同一句可能跟着多个标记，空白和句末标点不改变它们的归属。
    if (meaningful) {
      this.sentenceNumber++;
      this.lastWasGap =
        gap.test(sentence) &&
        !/但|不过|因此|所以|不妨|建议你|建议家长|[“「『‘"]/u.test(sentence);
    }
    if (cite && meaningful && !this.lastWasGap) {
      const matches = this.sources.flatMap((lines, i) =>
        supports(lines, sentence) ? [i] : [],
      );
      if (matches.length === 1) cite(matches[0]!);
      else if (!this.missing) {
        const prefix = text.slice(0, -this.sentence.length);
        this.missing = {
          boundary: !prefix.trim()
            ? 'start'
            : /\n[ \t\r]*\n\s*$/u.test(prefix)
              ? 'paragraph'
              : /\n\s*$/u.test(prefix)
                ? 'line'
                : 'inline',
          label: sentence.includes('通用建议')
            ? 'current'
            : prefix.includes('通用建议')
              ? 'earlier'
              : 'absent',
          quoted: /[“「『‘"]/u.test(sentence),
          sentence: this.sentenceNumber,
          matches: matches.length,
        };
      }
    }
    emit(this.spaces);
    this.spaces = '';
    this.sentence = '';
    this.ended = false;
    this.boundary = new SentenceBoundary();
    return this.lastWasGap;
  }

  validate() {
    if (this.missing)
      throw new CitationIssue('缺标句没有唯一完整依据', this.missing);
  }
}
