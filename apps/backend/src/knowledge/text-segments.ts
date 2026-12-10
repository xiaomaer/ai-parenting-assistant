const sentenceSegmenter = new Intl.Segmenter('zh', { granularity: 'sentence' });

function splitSection(text: string) {
  const characters = Array.from(text);
  if (characters.length <= 800) return [text];
  const boundaries = new Set<number>();
  let offset = 0;
  for (const { segment } of sentenceSegmenter.segment(text)) {
    offset += Array.from(segment).length;
    boundaries.add(offset);
  }
  for (let index = 1; index < characters.length; index++)
    if (characters[index] === '\n' && characters[index - 1] === '\n')
      boundaries.add(index + 1);
  const ends = [...boundaries].sort((a, b) => a - b);
  const chunks: string[] = [];
  let start = 0;
  while (start < characters.length) {
    if (characters.length - start <= 800) {
      const remaining = characters.slice(start).join('').trim();
      if (remaining) chunks.push(remaining);
      break;
    }
    const end =
      ends
        .filter((value) => value >= start + 400 && value <= start + 600)
        .at(-1) ??
      ends.find((value) => value > start + 600 && value <= start + 800) ??
      start + 600;
    chunks.push(characters.slice(start, end).join('').trim());
    start = ends.find((value) => value >= end - 80 && value < end) ?? end - 80;
  }
  return chunks;
}

export function splitKnowledgeSections(input: string) {
  const result: { text: string; headingPath: string[] }[] = [];
  const headings: string[] = [];
  let lines: string[] = [];

  const flush = () => {
    const text = lines.join('\n').trim();
    if (text)
      for (const chunk of splitSection(text))
        result.push({ text: chunk, headingPath: [...headings] });
    lines = [];
  };

  for (const line of input.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/u.exec(line);
    if (heading) {
      flush();
      headings.length = Math.min(headings.length, heading[1]!.length - 1);
      headings.push(heading[2]!);
    } else lines.push(line);
  }
  flush();
  return result;
}

export function splitKnowledgeText(text: string) {
  return splitKnowledgeSections(text).map((section) => section.text);
}
