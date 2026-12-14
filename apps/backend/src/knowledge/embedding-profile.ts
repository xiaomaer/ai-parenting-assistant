import { createHash } from 'node:crypto';
import { z } from 'zod';
import { KnowledgeError } from './errors.js';
import {
  baseURL,
  googleBaseURL,
  type ModelConnection,
} from '../models/connection-config.js';

export const chunkingVersion = 'structure-v1';

export const embeddingProfileSchema = z
  .object({
    provider: z.enum(['google', 'openai']),
    model: z.string().min(1),
    dimensions: z.number().int().min(1).max(4096),
    documentTask: z.enum(['RETRIEVAL_DOCUMENT', 'default']),
    queryTask: z.enum(['RETRIEVAL_QUERY', 'default']),
    chunkingVersion: z.literal(chunkingVersion),
    inputVersion: z.literal('title-path-text-v1'),
    endpoint: z
      .url()
      .refine((value) => {
        try {
          return baseURL(value, 'endpoint') === value;
        } catch {
          return false;
        }
      })
      .optional(),
  })
  .strict()
  .refine((profile) =>
    profile.provider === 'google'
      ? profile.documentTask === 'RETRIEVAL_DOCUMENT' &&
        profile.queryTask === 'RETRIEVAL_QUERY'
      : profile.documentTask === 'default' &&
        profile.queryTask === 'default' &&
        !!profile.endpoint,
  );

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

export function createEmbeddingProfile(
  connection: ModelConnection & { dimensions: number },
): EmbeddingProfile {
  return parseEmbeddingProfile({
    ...knowledgeEmbeddingProfile,
    provider: connection.protocol,
    model: connection.model,
    dimensions: connection.dimensions,
    documentTask:
      connection.protocol === 'google' ? 'RETRIEVAL_DOCUMENT' : 'default',
    queryTask: connection.protocol === 'google' ? 'RETRIEVAL_QUERY' : 'default',
    ...(connection.protocol === 'google' && connection.baseURL === googleBaseURL
      ? {}
      : { endpoint: connection.baseURL }),
  });
}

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

export function normalizeEmbedding(
  input: unknown,
  profile: EmbeddingProfile = knowledgeEmbeddingProfile,
) {
  const vector = parseEmbeddingVector(input, profile);
  const norm = Math.hypot(...vector);
  return parseEmbeddingVector(
    vector.map((value) => value / norm),
    profile,
  );
}
