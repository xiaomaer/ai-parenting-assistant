import {
  isGeneralAdviceParagraph,
  publicationIssue,
} from '../knowledge/publication.js';
import type { AnswerCitation } from '@parenting/contracts';
import type { SubtopicEvidence } from './subtopics.js';
import {
  CitationCoverage,
  CitationIssue,
  PublicationIssue,
} from './citation-coverage.js';

export type CitationPart = { delta: string } | { citation: AnswerCitation };

export class CitationParser {
  text = '';
  readonly citations: AnswerCitation[] = [];
  private buffer = '';
  private unicodeTail = '';
  private numbers = new Map<string, number>();
  private readonly coverage?: CitationCoverage;

  constructor(
    private readonly referenceIds: readonly string[],
    sources?: readonly string[],
    private readonly general = false,
  ) {
    if (sources?.length) this.coverage = new CitationCoverage(sources);
  }

  push(
    delta: string,
    final = false,
    allowed?: readonly string[],
    weatherFact = false,
  ): CitationPart[] {
    this.buffer += this.unicodeTail + delta;
    this.unicodeTail = '';
    if (!final && /[\uD800-\uDBFF]$/.test(this.buffer)) {
      this.unicodeTail = this.buffer.slice(-1);
      this.buffer = this.buffer.slice(0, -1);
    }
    if (this.general && !this.text) {
      this.buffer = this.buffer.trimStart();
      if (!final && '通用建议'.startsWith(this.buffer)) return [];
      if (this.buffer && !/^通用建议[：:\s]/u.test(this.buffer))
        this.buffer = '通用建议：' + this.buffer;
    }
    const output: CitationPart[] = [];

    const emit = (text: string) => {
      if (!text) return;
      this.text += text;
      if (this.text.length > 10000) throw new Error('引用正文超出边界');
      let chunk = '';
      for (const character of text) {
        if (chunk.length + character.length > 2000) {
          output.push({ delta: chunk });
          chunk = '';
        }
        chunk += character;
      }
      if (chunk) output.push({ delta: chunk });
    };

    const cite = (index: number, omit = false) => {
      const referenceId = this.referenceIds[index];
      if (
        !referenceId ||
        (allowed && !allowed.includes(referenceId)) ||
        this.citations.length >= 128
      )
        throw new CitationIssue('引用不属于本轮资料');
      if (omit || isGeneralAdviceParagraph(this.text)) return;
      if (!this.numbers.has(referenceId))
        this.numbers.set(referenceId, this.numbers.size + 1);
      const number = this.numbers.get(referenceId)!;
      const start = this.text.length;
      emit('[' + number + ']');
      const citation = { start, end: this.text.length, number, referenceId };
      this.citations.push(citation);
      output.push({ citation });
    };

    const complete = () =>
      this.coverage?.finish(
        emit,
        this.text,
        isGeneralAdviceParagraph(this.text) ? undefined : cite,
      );

    const prose = (text: string) => {
      if (weatherFact && this.coverage) complete();
      if (!this.coverage || weatherFact) emit(text);
      else this.coverage.write(text, emit, complete);
    };

    for (;;) {
      const start = allowed
        ? this.buffer.search(/\[cite:|\[(?=\d)/u)
        : this.buffer.indexOf('[cite:');
      if (start < 0) {
        let held = 0;
        for (let size = 1; size < 6 && size <= this.buffer.length; size++)
          if ('[cite:'.startsWith(this.buffer.slice(-size))) held = size;
        if (final) {
          if (held > 1) throw new CitationIssue('引用标记未闭合');
          held = 0;
        }
        prose(this.buffer.slice(0, this.buffer.length - held));
        this.buffer = held ? this.buffer.slice(-held) : '';
        break;
      }
      prose(this.buffer.slice(0, start));
      this.buffer = this.buffer.slice(start);
      if (!this.buffer.startsWith('[cite:'))
        throw new Error('不接受手写引用编号');
      const end = this.buffer.indexOf(']');
      if (end < 0) {
        if (final || this.buffer.length > 16)
          throw new CitationIssue('引用标记未闭合');
        break;
      }
      const match = /^\[cite:K([1-5])\]$/.exec(this.buffer.slice(0, end + 1));
      if (!match) throw new CitationIssue('引用不属于本轮资料');
      this.buffer = this.buffer.slice(end + 1);
      const gap = this.coverage?.finish(emit, this.text);
      cite(Number(match[1]) - 1, gap);
    }
    // 返回增量前检查累计正文，最终空增量也复核全文。
    if (this.general || this.coverage) {
      const issue = publicationIssue(this.text, this.general);
      if (issue) throw new PublicationIssue(issue);
    }
    if (this.general && /\[\d+\]/u.test(this.text))
      throw new CitationIssue('引用不属于本轮资料');
    if (final && this.coverage) {
      complete();
      this.coverage.validate();
    }
    return output;
  }
}

export class SubtopicCitationParser {
  private readonly parser: CitationParser;
  private buffer = '';
  private next = 0;
  private current: readonly string[] | undefined;
  private bodyStart = 0;

  constructor(
    referenceIds: readonly string[],
    private readonly subtopics: SubtopicEvidence,
  ) {
    this.parser = new CitationParser(referenceIds);
  }

  get citations() {
    return this.parser.citations;
  }

  push(delta: string, final = false): CitationPart[] {
    this.buffer += delta;
    const output: CitationPart[] = [];

    const consume = (text: string, end = false) => {
      if (!this.current) {
        if (text.trim()) throw new Error('子题正文必须跟在分题标记之后');
        return;
      }
      output.push(...this.parser.push(text, end, this.current));
      if (
        end &&
        !this.parser.text
          .slice(this.bodyStart)
          .replace(/\[\d+\]/gu, '')
          .trim()
      )
        throw new Error('子题正文为空');
    };

    const gap = () => {
      while (this.next < this.subtopics.length && !this.subtopics[this.next]) {
        const number = ++this.next;
        const separator = this.parser.text ? '\n\n' : '';
        output.push(
          ...this.parser.push(
            `${separator}本轮资料未找到能回答第 ${number} 问的依据。`,
            true,
          ),
        );
      }
    };

    while (this.buffer.length) {
      const marker = this.buffer.indexOf('[[');
      if (marker < 0) {
        const tail = !final && this.buffer.endsWith('[') ? '[' : '';
        consume(tail ? this.buffer.slice(0, -1) : this.buffer);
        this.buffer = tail;
        break;
      }
      consume(this.buffer.slice(0, marker));
      this.buffer = this.buffer.slice(marker);
      const token = this.buffer.slice(0, 6);
      const markers = ['[[Q1]]', '[[Q2]]'];
      if (
        !final &&
        token.length < 6 &&
        markers.some((value) => value.startsWith(token))
      )
        break;
      consume('', true);
      this.current = undefined;
      gap();
      const topic = this.subtopics[this.next];
      if (!topic || token !== markers[this.next])
        throw new Error('子题顺序或标记无效');
      const separator = this.parser.text ? '\n\n' : '';
      output.push(
        ...this.parser.push(`${separator}**第 ${this.next + 1} 问**\n\n`),
      );
      this.bodyStart = this.parser.text.length;
      this.current = topic.referenceIds;
      this.next++;
      this.buffer = this.buffer.slice(token.length);
    }
    if (final) {
      consume('', true);
      this.current = undefined;
      gap();
      if (this.next !== this.subtopics.length) throw new Error('缺少子题回答');
    }
    return output;
  }
}
