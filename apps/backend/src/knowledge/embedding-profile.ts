import { createHash } from 'node:crypto';
import { z } from 'zod';
import { KnowledgeError } from './errors.js';

export const chunkingVersion = 'paragraph-v1';

export const embeddingProfileSchema = z
  .object({
    provider: z.enum(['fixture', 'google']),
    model: z.string().trim().min(1).max(200),
    dimensions: z.number().int().min(1).max(4096),
    documentTask: z.literal('RETRIEVAL_DOCUMENT'),
    queryTask: z.literal('RETRIEVAL_QUERY'),
    chunkingVersion: z.literal(chunkingVersion),
  })
  .strict();

export type EmbeddingProfile = z.infer<typeof embeddingProfileSchema>;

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

export function assertMatchingProfiles(document: unknown, query: unknown) {
  if (embeddingProfileKey(document) !== embeddingProfileKey(query))
    throw new KnowledgeError('PROFILE_MISMATCH', '文档与查询的向量配置不一致');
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
