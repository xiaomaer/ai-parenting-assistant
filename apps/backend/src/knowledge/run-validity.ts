import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { conversations, runKnowledge, runs } from '../db/schema.js';
import type { KnowledgeChunk } from './chunks.js';
import { resolveKnowledgeCitations } from './citations.js';
import { KnowledgeError } from './errors.js';
import { parseManifest } from './manifest.js';
import type { readActiveKnowledge } from './repository.js';
import { lockKnowledgeMutation } from './vector-cleanup.js';

export type RunKnowledgeSnapshot = {
  purpose: 'localRetrieval';
  ageMonths: number | null;
  chunks: Pick<KnowledgeChunk, 'id' | 'sourceId' | 'version' | 'sourceHash'>[];
};
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export async function hasRunKnowledge(db: Pick<Database, 'execute'>) {
  const result = await db.execute(
    sql`SELECT to_regclass('public.run_knowledge') IS NOT NULL AS present`,
  );
  return result.rows[0]?.present === true;
}

// 内部取得知识维护锁；loader 在确认表存在且有绑定后才读来源。
export async function reconcileRunKnowledge(
  tx: Transaction,
  load: () => ReturnType<typeof readActiveKnowledge>,
) {
  if (!(await hasRunKnowledge(tx))) return false;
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
  if (!bound.length) return true;
  const result = await tx.execute(sql`SELECT current_database() AS name`);
  if (!/^parenting_t05_[a-f0-9]{32}_test$/.test(String(result.rows[0]?.name)))
    throw new KnowledgeError(
      'FIXTURE_DATABASE_REQUIRED',
      '依据维护仅允许随机T05隔离测试库',
    );
  const manifests = (await load()).map((row) =>
    parseManifest({
      ...row.metadata,
      originalText: row.originalText,
      chineseText: row.chineseText,
    }),
  );
  const invalid = bound.filter(({ snapshot }) => {
    if (
      !snapshot ||
      snapshot.purpose !== 'localRetrieval' ||
      !snapshot.chunks.length
    )
      return true;
    try {
      const ids = snapshot.chunks.map((chunk) => chunk.id);
      const current = resolveKnowledgeCitations(
        ids,
        ids,
        manifests,
        snapshot.ageMonths,
      );
      return snapshot.chunks.some(
        (chunk) =>
          !current.some(
            (item) =>
              item.id === chunk.id &&
              item.sourceId === chunk.sourceId &&
              item.version === chunk.version &&
              item.sourceHash === chunk.sourceHash,
          ),
      );
    } catch (error) {
      if (error instanceof KnowledgeError) return true;
      throw error;
    }
  });
  if (!invalid.length) return true;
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
      .set({ version: version + 1, historyStartAt: now })
      .where(and(eq(conversations.id, id), eq(conversations.version, version)))
      .returning({ id: conversations.id });
    if (!updated.length) continue;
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
  return true;
}
