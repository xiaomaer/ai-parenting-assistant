import { createHash } from 'node:crypto';
import type { KnowledgeManifest } from '../../src/knowledge/manifest.js';
import { splitKnowledgeText } from '../../src/knowledge/text-segments.js';

// 只生成测试内存中的虚构批准；不得用于真实资料或维护命令。
export function withFixturePolicy(
  input: KnowledgeManifest,
  ages: { minMonths: number; maxMonths: number }[],
): KnowledgeManifest & {
  retrievalPolicy: NonNullable<KnowledgeManifest['retrievalPolicy']>;
} {
  const permission = (status: 'allowed' | 'denied') => ({
    status,
    basis: '自编虚构用途记录，仅验证软件，不是真实资料批准',
    url: 'https://example.invalid/fictional-policy',
    checkedAt: '2026-12-07',
  });

  return {
    ...structuredClone(input),
    retrievalPolicy: {
      chunkingVersion: 'structure-v1' as const,
      purposes: {
        localRetrieval: permission('allowed'),
        remoteEmbedding: { ...permission('denied'), provider: 'google' },
        remoteRerank: { ...permission('denied'), provider: 'siliconflow' },
        remoteGeneration: { ...permission('denied'), provider: 'google' },
      },
      chunks: splitKnowledgeText(input.chineseText ?? input.originalText).map(
        (text, ordinal) => ({
          ordinal,
          textHash: createHash('sha256').update(text).digest('hex'),
          age: ages[ordinal]!,
        }),
      ),
      review: { reviewer: '虚构策略复核者', reviewedAt: '2026-12-07' },
    },
  };
}
