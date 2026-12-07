export function splitKnowledgeText(text: string) {
  const texts: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split(/\n\s*\n/u)) {
    const characters = Array.from(paragraph.trim());
    for (let offset = 0; offset < characters.length; offset += 800)
      texts.push(characters.slice(offset, offset + 800).join(''));
  }
  return texts;
}
