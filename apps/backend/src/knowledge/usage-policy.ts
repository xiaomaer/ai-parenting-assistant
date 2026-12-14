import { z } from 'zod';
import { KnowledgeError } from './errors.js';
import { prepareKnowledgeChunks } from './chunks.js';
import {
  manifestHash,
  parseManifest,
  type KnowledgeMetadata,
} from './manifest.js';
import { chunkingVersion } from './embedding-profile.js';

export const knowledgePurposeSchema = z.enum([
  'localRetrieval',
  'remoteEmbedding',
  'remoteRerank',
  'remoteGeneration',
]);
export type KnowledgePurpose = z.infer<typeof knowledgePurposeSchema>;

export const generationPurposes: readonly KnowledgePurpose[] = [
  'localRetrieval',
  'remoteEmbedding',
  'remoteRerank',
  'remoteGeneration',
];

export function requiredKnowledgePurposes(rerankEnabled: boolean) {
  return rerankEnabled
    ? generationPurposes
    : generationPurposes.filter((purpose) => purpose !== 'remoteRerank');
}

export type KnowledgeProviders = Partial<
  Record<'remoteEmbedding' | 'remoteGeneration' | 'remoteRerank', string>
>;

export type KnowledgeSourceState = {
  sourceId: string;
  version: string;
  hash: string;
  metadata: KnowledgeMetadata;
};

export function filterKnowledgeSources<T extends KnowledgeSourceState>(
  sources: readonly T[],
  purposes: readonly KnowledgePurpose[],
  providers: KnowledgeProviders = {},
) {
  const byId = new Map(sources.map((source) => [source.sourceId, source]));
  if (byId.size !== sources.length)
    throw new KnowledgeError('INVALID_SOURCE_SNAPSHOT', '有效来源快照存在冲突');
  const available = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const source of sources) {
      const policy = source.metadata.retrievalPolicy;
      if (
        available.has(source.sourceId) ||
        policy?.chunkingVersion !== chunkingVersion ||
        !purposes.every(
          (purpose) =>
            policy.purposes[purpose]?.status === 'allowed' &&
            (purpose !== 'remoteEmbedding' ||
              (source.metadata.permissions.embedding.status === 'allowed' &&
                ['google', 'openai'].includes(
                  policy.purposes.remoteEmbedding.provider,
                ) &&
                (!providers.remoteEmbedding ||
                  policy.purposes.remoteEmbedding.provider ===
                    providers.remoteEmbedding))) &&
            (purpose !== 'remoteRerank' ||
              (policy.purposes.remoteRerank.provider === 'siliconflow' &&
                (!providers.remoteRerank ||
                  policy.purposes.remoteRerank.provider ===
                    providers.remoteRerank))) &&
            (purpose !== 'remoteGeneration' ||
              (['google', 'openai'].includes(
                policy.purposes.remoteGeneration.provider,
              ) &&
                (!providers.remoteGeneration ||
                  policy.purposes.remoteGeneration.provider ===
                    providers.remoteGeneration))),
        )
      )
        continue;
      if (
        (source.metadata.dependencies ?? []).every((dependency) => {
          const support = byId.get(dependency.sourceId);
          return (
            available.has(dependency.sourceId) &&
            support?.version === dependency.version &&
            support.hash === dependency.hash
          );
        })
      ) {
        available.add(source.sourceId);
        changed = true;
      }
    }
  }
  return sources.filter((source) => available.has(source.sourceId));
}

export function usableKnowledgeChunks(
  currentInputs: readonly unknown[],
  input: unknown,
) {
  const purpose = knowledgePurposeSchema.safeParse(input);
  if (!purpose.success)
    throw new KnowledgeError('INVALID_KNOWLEDGE_PURPOSE', '资料用途无效');
  const manifests = currentInputs.map(parseManifest);
  return filterKnowledgeSources(
    manifests.map((manifest) => ({
      sourceId: manifest.sourceId,
      version: manifest.version,
      hash: manifestHash(manifest),
      metadata: manifest,
      manifest,
    })),
    [purpose.data],
  )
    .flatMap((source) => prepareKnowledgeChunks(source.manifest))
    .flatMap((chunk) =>
      chunk.age === null ? [] : [{ ...chunk, age: chunk.age }],
    );
}
