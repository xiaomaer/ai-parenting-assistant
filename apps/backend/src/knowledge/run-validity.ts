import { reconcileActionContexts } from '../action-cards/validity.js';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import {
  conversations,
  conversationSummaries,
  runKnowledge,
  runs,
} from '../db/schema.js';
import type { KnowledgeChunk } from './chunks.js';
import { validateKnowledgeCitations } from './vector-repository.js';
import {
  requiredKnowledgePurposes,
  knowledgePurposeSchema,
} from './usage-policy.js';
import { z } from 'zod';
import { KnowledgeError } from './errors.js';
import { lockKnowledgeMutation } from './vector-cleanup.js';

export type RunKnowledgeSnapshot = {
  version: 'knowledge-v1';
  purposes: readonly string[];
  ageMonths: number | null;
  chunks: Pick<KnowledgeChunk, 'id' | 'sourceId' | 'version' | 'sourceHash'>[];
};
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export const snapshotSchema = z
  .object({
    version: z.literal('knowledge-v1'),
    purposes: z
      .array(knowledgePurposeSchema)
      .refine((value) =>
        [false, true].some(
          (enabled) =>
            value.join(',') === requiredKnowledgePurposes(enabled).join(','),
        ),
      ),
    ageMonths: z.number().int().min(0).max(83).nullable(),
    chunks: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-f0-9]{64}$/),
            sourceId: z.string(),
            version: z.string(),
            sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
          })
          .strict(),
      )
      .min(1)
      .max(5),
  })
  .strict();

export async function reconcileRunKnowledge(tx: Transaction) {
  await lockKnowledgeMutation(tx);
  const bound = await tx
    .select({
      runId: runs.id,
      conversationId: runs.conversationId,
      conversationVersion: runs.conversationVersion,
      currentVersion: conversations.version,
      supersededAt: runs.supersededAt,
      snapshot: runKnowledge.snapshot,
    })
    .from(runKnowledge)
    .innerJoin(runs, eq(runs.id, runKnowledge.runId))
    .innerJoin(conversations, eq(conversations.id, runs.conversationId))
    .where(
      and(isNull(runKnowledge.invalidatedAt), isNotNull(runKnowledge.snapshot)),
    );
  if (!bound.length) {
    await reconcileActionContexts(tx);
    return true;
  }
  const invalid: typeof bound = [];
  for (const item of bound) {
    const parsed = snapshotSchema.safeParse(item.snapshot);
    if (!parsed.success) {
      invalid.push(item);
      continue;
    }
    const snapshot = parsed.data;
    try {
      const ids = snapshot.chunks.map((chunk) => chunk.id);
      const current = await validateKnowledgeCitations(
        tx,
        ids,
        ids,
        snapshot.ageMonths,
        snapshot.purposes,
      );
      if (
        snapshot.chunks.some(
          (chunk) =>
            !current.some(
              (candidate) =>
                candidate.id === chunk.id &&
                candidate.sourceId === chunk.sourceId &&
                candidate.version === chunk.version &&
                candidate.sourceHash === chunk.sourceHash,
            ),
        )
      )
        invalid.push(item);
    } catch (error) {
      if (!(error instanceof KnowledgeError)) throw error;
      invalid.push(item);
    }
  }
  if (!invalid.length) {
    await reconcileActionContexts(tx);
    return true;
  }
  const now = new Date();
  await tx
    .update(runKnowledge)
    .set({ invalidatedAt: now, reason: 'SOURCE_UNAVAILABLE' })
    .where(
      inArray(
        runKnowledge.runId,
        invalid.map((item) => item.runId),
      ),
    );
  const affected = new Map(
    invalid
      .filter(
        (item) =>
          item.supersededAt === null &&
          item.conversationVersion === item.currentVersion,
      )
      .map((item) => [item.conversationId, item.currentVersion]),
  );
  for (const [id, version] of [...affected].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const updated = await tx
      .update(conversations)
      .set({
        version: version + 1,
        historyStartAt: now,
        summaryRevision: sql`${conversations.summaryRevision} + 1`,
      })
      .where(and(eq(conversations.id, id), eq(conversations.version, version)))
      .returning({ id: conversations.id });
    if (!updated.length) continue;
    await tx
      .delete(conversationSummaries)
      .where(eq(conversationSummaries.conversationId, id));
    const old = await tx
      .select({ runId: runs.id })
      .from(runs)
      .where(
        and(
          eq(runs.conversationId, id),
          eq(runs.conversationVersion, version),
          isNull(runs.supersededAt),
        ),
      );
    if (!old.length) continue;
    await tx
      .update(runs)
      .set({ activity: [], actionContext: null, actionPayload: null })
      .where(
        inArray(
          runs.id,
          old.map((item) => item.runId),
        ),
      );
    await tx
      .insert(runKnowledge)
      .values(
        old.map(({ runId }) => ({
          runId,
          invalidatedAt: now,
          reason: 'CONTEXT_RESET' as const,
        })),
      )
      .onConflictDoNothing();
    await tx
      .update(runKnowledge)
      .set({ invalidatedAt: now, reason: 'CONTEXT_RESET' })
      .where(
        and(
          inArray(
            runKnowledge.runId,
            old.map((item) => item.runId),
          ),
          isNull(runKnowledge.invalidatedAt),
        ),
      );
  }
  await reconcileActionContexts(tx);
  return true;
}
