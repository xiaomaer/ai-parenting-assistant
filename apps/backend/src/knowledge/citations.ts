import { z } from 'zod';
import { KnowledgeError } from './errors.js';
import { usableKnowledgeChunks } from './usage-policy.js';

const citationInputSchema = z.object({
  requested: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(20),
  offered: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(20),
  ageMonths: z.number().int().min(0).max(72).nullable(),
});

// currentManifests 必须来自可信内部的 T04 有效读取快照，不能由客户端自报。
export function resolveKnowledgeCitations(
  requested: unknown,
  offered: unknown,
  currentManifests: readonly unknown[],
  ageMonths: unknown,
) {
  const input = citationInputSchema.safeParse({
    requested,
    offered,
    ageMonths,
  });
  if (!input.success)
    throw new KnowledgeError('INVALID_CITATIONS', '引用请求未通过校验');
  const current = new Map(
    usableKnowledgeChunks(currentManifests, 'localRetrieval').map((chunk) => [
      chunk.id,
      chunk,
    ]),
  );
  const available = new Set(input.data.offered);
  const age = input.data.ageMonths;
  return [...new Set(input.data.requested)].map((id) => {
    const chunk = current.get(id);
    const suitable =
      chunk &&
      (age === null
        ? chunk.age.minMonths === 0 && chunk.age.maxMonths === 72
        : age >= chunk.age.minMonths && age <= chunk.age.maxMonths);
    if (!available.has(id) || !suitable)
      throw new KnowledgeError(
        'CITATION_UNAVAILABLE',
        '引用不在本次有效且适用的资料范围内',
      );
    return chunk;
  });
}
