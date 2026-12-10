import { isDeepStrictEqual } from 'node:util';
import { and, eq, or } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { knowledgeDocumentVersions } from '../db/schema.js';
import { prepareKnowledgeChunks, type KnowledgeChunk } from './chunks.js';
import { parseManifest } from './manifest.js';

// 只允许完整的已批准正文，不从长文切片或重新编写摘要。
export function completeShortCard(input: unknown, candidate: KnowledgeChunk) {
  const manifest = parseManifest(input);
  const text = (manifest.chineseText ?? manifest.originalText)
    .replace(/\r\n?/g, '\n')
    .trim();
  if (Array.from(text).length > 800) return false;
  const prepared = prepareKnowledgeChunks(manifest);
  return (
    prepared.length === 1 &&
    prepared[0]!.text === text &&
    isDeepStrictEqual(prepared[0], candidate)
  );
}

export async function completeShortCards(
  store: Pick<Database, 'select'>,
  candidates: readonly KnowledgeChunk[],
) {
  if (!candidates.length) return [];
  const identities = [
    ...new Map(candidates.map((chunk) => [chunk.sourceId, chunk])).values(),
  ];
  const versions = await store
    .select()
    .from(knowledgeDocumentVersions)
    .where(
      or(
        ...identities.map((chunk) =>
          and(
            eq(knowledgeDocumentVersions.sourceId, chunk.sourceId),
            eq(knowledgeDocumentVersions.version, chunk.version),
            eq(knowledgeDocumentVersions.hash, chunk.sourceHash),
          ),
        ),
      ),
    );
  return candidates.filter((chunk) => {
    const source = versions.find(
      (row) =>
        row.sourceId === chunk.sourceId &&
        row.version === chunk.version &&
        row.hash === chunk.sourceHash,
    );
    return (
      source &&
      completeShortCard(
        {
          ...source.metadata,
          originalText: source.originalText,
          chineseText: source.chineseText,
        },
        chunk,
      )
    );
  });
}
