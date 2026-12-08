import { activeRunStatuses } from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { createFixtureVectorRepository } from '../knowledge/fixture-vector-repository.js';
import { KnowledgeError } from '../knowledge/errors.js';
import type { KnowledgeChunk } from '../knowledge/chunks.js';
import type { RunRepository } from './repository.js';
import { runKnowledge } from '../db/schema.js';

export type FixtureKnowledgeConfig = {
  profile: unknown;
  vector: unknown;
  limit?: number;
};
type Snapshot = {
  ownerId: string;
  ageMonths: number | null;
  ids: string[];
  chunks: KnowledgeChunk[];
};

const active = (status: string) =>
  (activeRunStatuses as readonly string[]).includes(status);

export function withFixtureKnowledge(
  db: Database,
  base: RunRepository,
  config: FixtureKnowledgeConfig,
): RunRepository {
  const knowledge = createFixtureVectorRepository(db);
  const snapshots = new Map<string, Snapshot>();

  const reject = async (ownerId: string, id: string, error: unknown) => {
    await base.stop(
      ownerId,
      id,
      error instanceof KnowledgeError ? 'CHECK_FAILED' : 'INTERRUPTED',
      error instanceof KnowledgeError ? 'rejected' : 'failed',
    );
    snapshots.delete(id);
    return base.check(ownerId, id);
  };

  return {
    ...base,
    async context(ownerId, id) {
      const row = await base.check(ownerId, id);
      if (!active(row.status)) return { ageMonths: null, messages: [] };
      try {
        const context = await base.context(ownerId, id, true);
        if (row.mode !== 'fixture' || typeof context === 'string')
          throw new KnowledgeError(
            'FIXTURE_CONTEXT_REQUIRED',
            '知识联调仅限本地替身聊天',
          );
        let snapshot = snapshots.get(id);
        if (!snapshot) {
          const hits = await knowledge.search(
            config.profile,
            config.vector,
            context.ageMonths,
            config.limit,
          );
          if (!hits.length)
            throw new KnowledgeError('KNOWLEDGE_REQUIRED', '缺少本次有效依据');
          snapshot = {
            ownerId,
            ageMonths: context.ageMonths,
            ids: hits.map((hit) => hit.chunk.id),
            chunks: hits.map((hit) => hit.chunk),
          };
          snapshots.set(id, snapshot);
        }
        return { ...context, knowledge: structuredClone(snapshot.chunks) };
      } catch (error) {
        await reject(ownerId, id, error);
        return { ageMonths: null, messages: [] };
      }
    },
    async check(ownerId, id, change) {
      const row = await base.check(ownerId, id);
      if (!active(row.status)) {
        snapshots.delete(id);
        return row;
      }
      const snapshot = snapshots.get(id);
      if (!snapshot) {
        if (change && 'result' in change)
          return reject(
            ownerId,
            id,
            new KnowledgeError('KNOWLEDGE_REQUIRED', '缺少运行依据快照'),
          );
        return change ? base.check(ownerId, id, change) : row;
      }
      // 原仓储已校验归属；快照仍显式按 owner 绑定，不接受客户端依据。
      if (snapshot.ownerId !== ownerId)
        return reject(
          ownerId,
          id,
          new KnowledgeError('INVALID_SOURCE_SNAPSHOT', '运行依据快照不匹配'),
        );
      try {
        let checked: Awaited<ReturnType<RunRepository['check']>>;
        if (change && 'result' in change) {
          checked = await knowledge.commitWithCitations(
            snapshot.ids,
            snapshot.ids,
            snapshot.ageMonths,
            async (tx) => {
              const completed = await base.checkInTransaction(
                tx,
                ownerId,
                id,
                change,
              );
              if (completed.status === 'completed')
                await tx.insert(runKnowledge).values({
                  runId: id,
                  snapshot: {
                    purpose: 'localRetrieval',
                    ageMonths: snapshot.ageMonths,
                    chunks: snapshot.chunks.map(
                      ({ id, sourceId, version, sourceHash }) => ({
                        id,
                        sourceId,
                        version,
                        sourceHash,
                      }),
                    ),
                  },
                });
              return completed;
            },
          );
        } else {
          await knowledge.citations(
            snapshot.ids,
            snapshot.ids,
            snapshot.ageMonths,
          );
          checked = await base.check(ownerId, id, change);
        }
        if (!active(checked.status)) snapshots.delete(id);
        return checked;
      } catch (error) {
        return reject(ownerId, id, error);
      }
    },
    async stop(ownerId, id, reason, status) {
      const row = await base.stop(ownerId, id, reason, status);
      if (snapshots.get(id)?.ownerId === ownerId) snapshots.delete(id);
      return row;
    },
  };
}
