import { createHash } from 'node:crypto';
import { z } from 'zod';
import { formats, purposes, type SourceSummary } from '@parenting/contracts';
import { kbSources } from '../../db/schema.js';
import type { Database } from '../../db/client.js';
import type { KnowledgeServices } from '../clients.js';
import {
  embeddingProfileKey,
  knowledgeEmbeddingProfile,
  normalizeEmbedding,
} from '../embedding-profile.js';
import { readModelConfig } from '../../models/config.js';

export type Source = typeof kbSources.$inferSelect;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export class LibraryError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function conflict(): never {
  throw new LibraryError(409, '资料或草稿状态已变化，请刷新后重新确认');
}

export function missing(): never {
  throw new LibraryError(404, '没有找到对应记录');
}

export const hash = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');

export const age = z
  .strictObject({
    minMonths: z.int().min(0).max(72),
    maxMonths: z.int().min(0).max(72),
  })
  .refine((a) => a.minMonths <= a.maxMonths);
export const short = z.string().trim().max(300);
export const required = short.min(1);
export const metadata = z
  .strictObject({
    requestKey: z.uuid(),
    format: z.enum(formats),
    title: required,
    author: required,
    topic: short,
    origin: z.string().trim().min(1).max(2048),
    purpose: z.enum(purposes),
    storage: z.literal(true),
    embedding: z.boolean(),
    generation: z.boolean(),
    rerank: z.boolean(),
    review: z.enum(['ordinary', 'pending', 'reviewed']),
    reviewBasis: short,
    age: age.nullable(),
    ageBasis: short,
  })
  .refine(
    (a) => (!a.age || a.ageBasis) && (a.review !== 'reviewed' || a.reviewBasis),
  );
export const idParam = z.strictObject({ id: z.uuid() });
export const offset = z.coerce.number().int().min(0).max(1000000).default(0);
export const revision = z.int().positive();
export const pageSize = 12;

export function summary(s: Source): SourceSummary {
  const { id, status, stage, revision, completed, total, count, error } = s;
  const { requestKey: _, ...meta } = s.metadata;
  return {
    ...meta,
    id,
    status,
    stage,
    revision,
    completed,
    total,
    count,
    error,
  };
}

export function profile(k: KnowledgeServices) {
  return hash(
    'library-v1:' + embeddingProfileKey(k.profile ?? knowledgeEmbeddingProfile),
  );
}

export function provider(k: KnowledgeServices | null) {
  const chat = readModelConfig();
  return hash(
    JSON.stringify([
      chat.protocol,
      chat.baseURL,
      chat.model,
      k?.providers?.remoteEmbedding ?? k?.profile?.provider ?? 'google',
      k ? profile(k) : null,

      process.env.RERANK_BASE_URL,
      process.env.RERANK_MODEL_ID,
    ]),
  );
}

export function requireService(k: KnowledgeServices | null) {
  if (!k) throw new LibraryError(503, '知识服务未启用');
  return k;
}

export async function embedDocument(k: KnowledgeServices, text: string) {
  const vector = await k.embed(
    text,
    'RETRIEVAL_DOCUMENT',
    AbortSignal.timeout(90000),
  );
  return {
    embedding: normalizeEmbedding(vector, k.profile),
    profile: profile(k),
  };
}

export const sensitive =
  /用药|剂量|诊断|治疗|发热|发烧|急救|窒息|过敏|医疗|安全风险|疾病|疫苗|伤害|自杀|烫伤|中毒/u;
