import { createHash } from 'node:crypto';
import { chunkingVersion } from './embedding-profile.js';
import { manifestHash, parseManifest } from './manifest.js';
import { splitKnowledgeText } from './text-segments.js';

export type KnowledgeChunk = ReturnType<typeof prepareKnowledgeChunks>[number];

export function prepareKnowledgeChunks(input: unknown) {
  const manifest = parseManifest(input);
  const sourceHash = manifestHash(manifest);
  const textField =
    manifest.chineseText === null ? 'originalText' : 'chineseText';
  const texts = splitKnowledgeText(manifest[textField]!);
  return texts.map((text, ordinal) => {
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
