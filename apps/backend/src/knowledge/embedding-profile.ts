import { createHash } from 'node:crypto';
import { z } from 'zod';
import { KnowledgeError } from './errors.js';

export const chunkingVersion = 'structure-v1';

export const embeddingProfileSchema = z
  .object({
    provider: z.literal('google'),
    model: z.literal('gemini-embedding-001'),
    dimensions: z.literal(768),
    documentTask: z.literal('RETRIEVAL_DOCUMENT'),
    queryTask: z.literal('RETRIEVAL_QUERY'),
    chunkingVersion: z.literal(chunkingVersion),
    inputVersion: z.literal('title-path-text-v1'),
  })
  .strict();

export type EmbeddingProfile = z.infer<typeof embeddingProfileSchema>;

export const knowledgeEmbeddingProfile: EmbeddingProfile = {
  provider: 'google',
  model: 'gemini-embedding-001',
  dimensions: 768,
  documentTask: 'RETRIEVAL_DOCUMENT',
  queryTask: 'RETRIEVAL_QUERY',
  chunkingVersion,
  inputVersion: 'title-path-text-v1',
};

export function parseEmbeddingProfile(input: unknown): EmbeddingProfile {
  const result = embeddingProfileSchema.safeParse(input);
  if (!result.success)
    throw new KnowledgeError('INVALID_EMBEDDING_PROFILE', '向量配置未通过校验');
  return result.data;
}

export function embeddingProfileKey(input: unknown) {
  return createHash('sha256')
    .update(JSON.stringify(parseEmbeddingProfile(input)))
    .digest('hex');
}

export function parseEmbeddingVector(input: unknown, profile: unknown) {
  const { dimensions } = parseEmbeddingProfile(profile);
  const result = z
    .array(z.number().finite())
    .length(dimensions)
    .safeParse(input);
  const vector = result.success ? result.data.map(Math.fround) : [];
  if (
    !result.success ||
    !vector.every(Number.isFinite) ||
    !vector.some((value) => value !== 0)
  )
    throw new KnowledgeError('INVALID_EMBEDDING_VECTOR', '向量维度或数值无效');
  return vector;
}

export function normalizeEmbedding(input: unknown) {
  const vector = parseEmbeddingVector(input, knowledgeEmbeddingProfile);
  const norm = Math.hypot(...vector);
  return parseEmbeddingVector(
    vector.map((value) => value / norm),
    knowledgeEmbeddingProfile,
  );
}
