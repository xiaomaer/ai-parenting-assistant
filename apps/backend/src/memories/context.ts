import { and, eq, sql } from 'drizzle-orm';
import type { MemoryContext } from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { memories, runs } from '../db/schema.js';

export const usableMemoryHistory = sql<boolean>`
  ${runs.memoryContext} is null and not ${runs.memoryHistoryExcluded}
`;

export class MemoryInputLimitError extends Error {}

export async function readRunMemory(
  store: Pick<Database, 'select'>,
  ownerId: string,
  childId: string | null,
  context: MemoryContext,
) {
  if (!childId) return null;
  const [memory] = await store
    .select({ text: memories.text, version: memories.version })
    .from(memories)
    .where(
      and(
        eq(memories.ownerId, ownerId),
        eq(memories.childId, childId),
        eq(memories.id, context.memoryId),
      ),
    );
  return memory ?? null;
}
