import { createHash } from 'node:crypto';
import { chunkingVersion } from './embedding-profile.js';
import { manifestHash, parseManifest } from './manifest.js';
import { splitKnowledgeSections } from './text-segments.js';

export type KnowledgeChunk = ReturnType<
  typeof prepareKnowledgeChunks
>[number] & {
  missing?: string[];
  discovery?: 'selected' | 'fallback';
};

export function prepareKnowledgeChunks(input: unknown) {
  const manifest = parseManifest(input);
  const sourceHash = manifestHash(manifest);
  const textField =
    manifest.chineseText === null ? 'originalText' : 'chineseText';
  const sections = splitKnowledgeSections(manifest[textField]!);
  return sections.map(({ text, headingPath }, ordinal) => {
    const textHash = createHash('sha256').update(text).digest('hex');
    const id = createHash('sha256')
      .update(
        JSON.stringify([
          chunkingVersion,
          manifest.sourceId,
          manifest.version,
          sourceHash,
          textField,
          ordinal,
          textHash,
        ]),
      )
      .digest('hex');
    return {
      id,
      sourceId: manifest.sourceId,
      version: manifest.version,
      sourceHash,
      chunkingVersion,
      textField,
      ordinal,
      textHash,
      text,
      headingPath,
      title: manifest.title,
      url: manifest.url,
      locator: manifest.locator,
      limitations: manifest.limitations,
      age: manifest.retrievalPolicy
        ? { ...manifest.retrievalPolicy.chunks[ordinal]!.age }
        : null,
    };
  });
}
