import { z } from 'zod';
import { KnowledgeError } from './errors.js';
import { prepareKnowledgeChunks } from './chunks.js';
import { manifestHash, parseManifest } from './manifest.js';

export const knowledgePurposeSchema = z.enum([
  'localRetrieval',
  'remoteEmbedding',
  'remoteGeneration',
]);
export type KnowledgePurpose = z.infer<typeof knowledgePurposeSchema>;

export function usableKnowledgeChunks(
  currentInputs: readonly unknown[],
  input: unknown,
) {
  const purpose = knowledgePurposeSchema.safeParse(input);
  if (!purpose.success)
    throw new KnowledgeError('INVALID_KNOWLEDGE_PURPOSE', '资料用途无效');
  const manifests = currentInputs.map(parseManifest);
  const sources = new Map(
    manifests.map((manifest) => [
      manifest.sourceId,
      {
        manifest,
        hash: manifestHash(manifest),
      },
    ]),
  );
  if (sources.size !== manifests.length)
    throw new KnowledgeError('INVALID_SOURCE_SNAPSHOT', '有效来源快照存在冲突');
  const available = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const manifest of manifests) {
      if (
        available.has(manifest.sourceId) ||
        manifest.retrievalPolicy?.purposes[purpose.data].status !== 'allowed' ||
        (purpose.data === 'remoteEmbedding' &&
          manifest.permissions.embedding.status !== 'allowed')
      )
        continue;
      const supported = (manifest.dependencies ?? []).every((dependency) => {
        const source = sources.get(dependency.sourceId);
        return (
          available.has(dependency.sourceId) &&
          source?.manifest.version === dependency.version &&
          source.hash === dependency.hash
        );
      });
      if (supported) {
        available.add(manifest.sourceId);
        changed = true;
      }
    }
  }
  return manifests
    .filter((manifest) => available.has(manifest.sourceId))
    .flatMap(prepareKnowledgeChunks)
    .flatMap((chunk) =>
      chunk.age === null ? [] : [{ ...chunk, age: chunk.age }],
    );
}
