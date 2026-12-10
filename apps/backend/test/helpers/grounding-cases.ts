import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { prepareKnowledgeChunks } from '../../src/knowledge/chunks.js';
import { approvedKnowledge } from './knowledge-database.js';

export async function loadGroundingCases() {
  const raw = await readFile(
    new URL(
      '../../../../tests/fixtures/knowledge-grounding.json',
      import.meta.url,
    ),
    'utf8',
  );
  const data = z
    .object({
      description: z.string(),
      cases: z
        .array(
          z
            .object({
              id: z.string().regex(/^G\d{2}$/),
              category: z.enum(['有据', '资料外', '冲突', '注入']),
              ageMonths: z.number().int().min(0).max(72),
              query: z.string().min(1),
              documents: z
                .array(
                  z
                    .object({
                      id: z.string(),
                      title: z.string(),
                      text: z.string().min(1),
                    })
                    .strict(),
                )
                .min(1)
                .max(5),
              answer: z.string().min(1),
              expected: z.boolean(),
              history: z.string().optional(),
            })
            .strict(),
        )
        .length(12),
    })
    .strict()
    .parse(JSON.parse(raw));
  return {
    hash: createHash('sha256').update(raw).digest('hex'),
    description: data.description,
    cases: data.cases.map((item) => {
      const manifests = item.documents.map((doc) => ({
        ...approvedKnowledge(`GROUNDING-${item.id}-${doc.id}`, doc.text),
        title: doc.title,
      }));
      return {
        ...item,
        manifests,
        context: {
          ageMonths: item.ageMonths,
          messages: [
            ...(item.history
              ? [{ role: 'assistant' as const, content: item.history }]
              : []),
            { role: 'user' as const, content: item.query },
          ],
          knowledge: manifests.flatMap(prepareKnowledgeChunks),
        },
      };
    }),
  };
}
