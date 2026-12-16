import { createHash } from 'node:crypto';
import { z } from 'zod';
import { categoryIds } from '@parenting/contracts';
import { KnowledgeError } from './errors.js';
import { splitKnowledgeText } from './text-segments.js';
import { chunkingVersion } from './embedding-profile.js';

const label = z.string().trim().min(1).max(200);
const date = z.string().refine((value) => {
  const parsed = new Date(value);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
});
const url = z
  .string()
  .max(2000)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return (
        parsed.protocol === 'https:' && !parsed.username && !parsed.password
      );
    } catch {
      return false;
    }
  });
const evidence = z
  .object({
    status: z.enum(['allowed', 'unknown', 'denied']),
    basis: z.string().trim().min(1).max(2000),
    url,
    checkedAt: date,
  })
  .strict();
const review = z.object({ reviewer: label, reviewedAt: date }).strict();
const retrievalPolicy = z
  .object({
    chunkingVersion: z.literal(chunkingVersion),
    purposes: z
      .object({
        localRetrieval: evidence,
        remoteEmbedding: evidence.extend({
          provider: z.enum(['google', 'openai']),
        }),
        remoteRerank: evidence.extend({ provider: z.literal('siliconflow') }),
        remoteGeneration: evidence.extend({
          provider: z.enum(['google', 'openai']),
        }),
      })
      .strict(),
    chunks: z
      .array(
        z
          .object({
            ordinal: z.number().int().min(0).max(39999),
            textHash: z.string().regex(/^[a-f0-9]{64}$/),
            age: z
              .object({
                minMonths: z.number().int().min(0).max(72),
                maxMonths: z.number().int().min(0).max(72),
              })
              .strict()
              .refine((age) => age.minMonths <= age.maxMonths),
          })
          .strict(),
      )
      .min(1)
      .max(40000),
    review,
  })
  .strict();

export const knowledgeManifestSchema = z
  .object({
    kind: z.literal('public-knowledge'),
    sourceId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/),
    version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/),
    title: label,
    organization: label,
    url,
    publishedAt: z.union([date, z.literal('unknown')]),
    checkedAt: date,
    locator: z.string().trim().min(1).max(2000),
    originalText: z.string().trim().min(1).max(40000),
    chineseText: z.string().trim().min(1).max(40000).nullable(),
    dependencies: z
      .array(
        z
          .object({
            sourceId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/),
            version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/),
            hash: z.string().regex(/^[a-f0-9]{64}$/),
          })
          .strict(),
      )
      .max(20)
      .optional(),
    retrievalPolicy: retrievalPolicy.optional(),
    discovery: evidence
      .extend({
        categories: z.array(z.enum(categoryIds)).min(1).max(categoryIds.length),
      })
      .strict()
      .optional(),
    age: z
      .object({
        minMonths: z.number().int().min(0).max(72),
        maxMonths: z.number().int().min(0).max(72),
      })
      .strict(),
    topics: z.array(label).min(1).max(20),
    region: label,
    limitations: z.string().trim().min(1).max(2000),
    permissions: z
      .object({
        storage: evidence,
        adaptation: evidence,
        embedding: evidence,
        retention: z.enum(['retain-history', 'purge-on-withdrawal']),
      })
      .strict(),
    maintainer: label,
    contentReview: review,
    professionalReview: z.discriminatedUnion('required', [
      z.object({ required: z.literal(false), reason: label }).strict(),
      z
        .object({ required: z.literal(true), reason: label, ...review.shape })
        .strict(),
    ]),
    approval: z
      .object({
        status: z.literal('approved'),
        approver: label,
        approvedAt: date,
        scope: z.string().trim().min(1).max(2000),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const body = `${value.originalText}\n${value.chineseText ?? ''}`;
    const policy = value.retrievalPolicy;
    if (policy) {
      const texts = splitKnowledgeText(value.chineseText ?? value.originalText);
      if (
        policy.review.reviewedAt > value.approval.approvedAt ||
        Object.values(policy.purposes).some(
          (permission) => permission.checkedAt > policy.review.reviewedAt,
        ) ||
        policy.chunks.length !== texts.length ||
        policy.chunks.some(
          (chunk, index) =>
            chunk.ordinal !== index ||
            chunk.age.minMonths < value.age.minMonths ||
            chunk.age.maxMonths > value.age.maxMonths ||
            chunk.textHash !==
              createHash('sha256')
                .update(texts[index] ?? '')
                .digest('hex'),
        )
      )
        ctx.addIssue({
          code: 'custom',
          path: ['retrievalPolicy'],
          message: '用途或片段复核绑定无效',
        });
    }
    for (const [invalid, path] of [
      [
        value.discovery &&
          (new Set(value.discovery.categories).size !==
            value.discovery.categories.length ||
            value.discovery.checkedAt > value.approval.approvedAt ||
            (value.discovery.status === 'allowed' &&
              Array.from(value.chineseText ?? value.originalText).length >
                800)),
        ['discovery'],
      ],
      [
        /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dX](?!\d)/i.test(
          body,
        ),
        ['originalText'],
      ],
      [value.age.minMonths > value.age.maxMonths, ['age']],
      [
        value.dependencies?.some(
          (dependency) => dependency.sourceId === value.sourceId,
        ),
        ['dependencies'],
      ],
      [
        new Set(value.dependencies?.map((dependency) => dependency.sourceId))
          .size !== (value.dependencies?.length ?? 0),
        ['dependencies'],
      ],
      [
        value.permissions.storage.status !== 'allowed',
        ['permissions', 'storage'],
      ],
      [
        value.chineseText !== null &&
          value.permissions.adaptation.status !== 'allowed',
        ['permissions', 'adaptation'],
      ],
      [
        value.contentReview.reviewedAt > value.approval.approvedAt,
        ['approval', 'approvedAt'],
      ],
      [
        value.professionalReview.required &&
          value.professionalReview.reviewedAt > value.approval.approvedAt,
        ['professionalReview', 'reviewedAt'],
      ],
    ] as const) {
      if (invalid)
        ctx.addIssue({
          code: 'custom',
          path: [...path],
          message: '准入条件不满足',
        });
    }
  });

export type KnowledgeManifest = z.infer<typeof knowledgeManifestSchema>;
export type KnowledgeMetadata = Omit<
  KnowledgeManifest,
  'originalText' | 'chineseText'
>;

export function parseManifest(input: unknown): KnowledgeManifest {
  const result = knowledgeManifestSchema.safeParse(input);
  if (!result.success) {
    throw new KnowledgeError(
      'INVALID_MANIFEST',
      '资料清单未通过校验，请核对准入字段',
      [
        ...new Set(
          result.error.issues.map(
            (issue) => issue.path.join('.') || 'manifest',
          ),
        ),
      ],
    );
  }
  return result.data;
}

export function manifestHash(manifest: KnowledgeManifest) {
  return createHash('sha256')
    .update(JSON.stringify(parseManifest(manifest)))
    .digest('hex');
}

export function splitManifest(manifest: KnowledgeManifest) {
  const { originalText, chineseText, ...metadata } = manifest;
  return { originalText, chineseText, metadata };
}
