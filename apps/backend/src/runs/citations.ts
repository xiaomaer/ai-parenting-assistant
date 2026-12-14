import type { AnswerCitation } from '@parenting/contracts';

export type CitationPart = { delta: string } | { citation: AnswerCitation };

function isGeneralAdviceParagraph(text: string) {
  const paragraph = text.split(/\r?\n[ \t]*\r?\n/u).at(-1)!;
  return /^(?:#{1,6}[ \t]+)?(?:\*{1,2}|_{1,2})?通用建议(?:\*{1,2}|_{1,2})?(?:[：:]|\s|$)/u.test(
    paragraph.trimStart(),
  );
}

export class CitationParser {
  text = '';
  readonly citations: AnswerCitation[] = [];
  private buffer = '';
  private unicodeTail = '';
  private numbers = new Map<string, number>();

  constructor(private readonly referenceIds: readonly string[]) {}

  push(delta: string, final = false): CitationPart[] {
    this.buffer += this.unicodeTail + delta;
    this.unicodeTail = '';
    if (!final && /[\uD800-\uDBFF]$/.test(this.buffer)) {
      this.unicodeTail = this.buffer.slice(-1);
      this.buffer = this.buffer.slice(0, -1);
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

    for (;;) {
      const start = this.buffer.indexOf('[cite:');
      if (start < 0) {
        let held = 0;
        for (let size = 1; size < 6 && size <= this.buffer.length; size++)
          if ('[cite:'.startsWith(this.buffer.slice(-size))) held = size;
        if (final) {
          if (held > 1) throw new Error('引用标记未闭合');
          held = 0;
        }
        emit(this.buffer.slice(0, this.buffer.length - held));
        this.buffer = held ? this.buffer.slice(-held) : '';
        break;
      }
      emit(this.buffer.slice(0, start));
      this.buffer = this.buffer.slice(start);
      const end = this.buffer.indexOf(']');
      if (end < 0) {
        if (final || this.buffer.length > 16) throw new Error('引用标记未闭合');
        break;
      }
      const match = /^\[cite:K([1-5])\]$/.exec(this.buffer.slice(0, end + 1));
      const referenceId = match
        ? this.referenceIds[Number(match[1]) - 1]
        : undefined;
      if (!referenceId || this.citations.length >= 128)
        throw new Error('引用不属于本轮资料');
      this.buffer = this.buffer.slice(end + 1);
      if (isGeneralAdviceParagraph(this.text)) continue;
      if (!this.numbers.has(referenceId))
        this.numbers.set(referenceId, this.numbers.size + 1);
      const number = this.numbers.get(referenceId)!;
      const position = this.text.length;
      emit(`[${number}]`);
      const citation = {
        start: position,
        end: this.text.length,
        number,
        referenceId,
      };
      this.citations.push(citation);
      output.push({ citation });
    }
    return output;
  }
}
