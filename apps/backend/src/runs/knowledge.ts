import type { ActivityReporter } from './activity.js';
import {
  activeRunStatuses,
  isKnowledgeChatAnswer,
  getChatInputNotices,
  type RetrievalStatus,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { createVectorRepository } from '../knowledge/vector-repository.js';
import { retrieveKnowledge } from '../knowledge/pipeline.js';
import { requiredKnowledgePurposes } from '../knowledge/usage-policy.js';
import type { KnowledgeServices } from '../knowledge/clients.js';
import { KnowledgeError } from '../knowledge/errors.js';
import type { KnowledgeChunk } from '../knowledge/chunks.js';
import type { RunRepository } from './repository.js';
import { completeShortCards } from '../knowledge/excerpts.js';
import { runKnowledge } from '../db/schema.js';
import { UpstreamError, upstreamReason } from '../models/upstream.js';
import { isWeatherOnly } from '../weather/request-scope.js';

type Snapshot = {
  ownerId: string;
  ageMonths: number | null;
  ids: string[];
  chunks: KnowledgeChunk[];
  message: string;
  status: RetrievalStatus;
};

const active = (status: string) =>
  (activeRunStatuses as readonly string[]).includes(status);

export function withKnowledge(
  db: Database,
  base: RunRepository,
  services: KnowledgeServices,
  weatherEnabled = false,
): RunRepository {
  const knowledge = createVectorRepository(
    db,
    services.profile,
    services.providers,
  );
  const purposes = requiredKnowledgePurposes(services.rerank !== null);
  const snapshots = new Map<string, Snapshot>();

  const reject = async (ownerId: string, id: string, error: unknown) => {
    await base.stop(
      ownerId,
      id,
      error instanceof UpstreamError
        ? upstreamReason(error)
        : error instanceof KnowledgeError
          ? error.code === 'NO_KNOWLEDGE'
            ? 'KNOWLEDGE_UNAVAILABLE'
            : error.code === 'QUERY_CONTEXT_REQUIRED'
              ? 'KNOWLEDGE_NEEDS_CONTEXT'
              : error.code === 'KNOWLEDGE_RATE_LIMITED'
                ? 'UPSTREAM_LIMITED'
                : error.code === 'KNOWLEDGE_UPSTREAM_ERROR' ||
                    error.code === 'INVALID_RERANK'
                  ? 'KNOWLEDGE_SERVICE_ERROR'
                  : 'CHECK_FAILED'
          : 'INTERRUPTED',
      error instanceof UpstreamError
        ? error.category === 'limited'
          ? 'limited'
          : 'failed'
        : error instanceof KnowledgeError
          ? error.code === 'KNOWLEDGE_RATE_LIMITED'
            ? 'limited'
            : error.code === 'KNOWLEDGE_UPSTREAM_ERROR' ||
                error.code === 'INVALID_RERANK'
              ? 'failed'
              : 'rejected'
          : 'failed',
    );
    snapshots.delete(id);
    return base.check(ownerId, id);
  };

  return {
    ...base,
    async context(
      ownerId,
      id,
      _required = true,
      signal = AbortSignal.timeout(90000),
      activity?: ActivityReporter,
    ) {
      const row = await base.check(ownerId, id);
      if (!active(row.status)) return { ageMonths: null, messages: [] };
      if (
        row.inputText === null ||
        (weatherEnabled && isWeatherOnly(row.inputText, row.mode))
      )
        return base.context(ownerId, id, false, signal);
      try {
        let snapshot = snapshots.get(id);
        if (!snapshot) {
          const context = await base.retrievalContext(ownerId, id, signal);
          let hits: KnowledgeChunk[] = [];
          let status: RetrievalStatus = 'matched';

          const retrieve = async () => {
            try {
              hits = await retrieveKnowledge(
                db,
                services,
                context.query,
                context.ageMonths,
                signal,
                async () => {
                  const checked = await base.check(ownerId, id);
                  if (!active(checked.status))
                    throw new KnowledgeError('RUN_INACTIVE', '本轮运行已结束');
                },
                undefined,
                activity,
              );
            } catch (error) {
              if (
                error instanceof KnowledgeError &&
                error.code === 'NO_KNOWLEDGE'
              )
                status = 'empty';
              else throw error;
            }
            return hits;
          };

          if (
            getChatInputNotices(row.inputText).some(
              (notice) => notice.kind === 'safety',
            )
          )
            status = 'skipped';
          else {
            try {
              if (activity)
                await activity.run('retrieving', retrieve, (value) => ({
                  status: value.length ? 'succeeded' : 'empty',
                  summary: value.length
                    ? `找到 ${value.length} 条可参考资料`
                    : '未找到直接相关资料',
                }));
              else await retrieve();
            } catch (error) {
              signal.throwIfAborted();
              if (
                error instanceof UpstreamError &&
                ['network', 'busy'].includes(error.category)
              )
                status = 'unavailable';
              else throw error;
            }
          }
          snapshot = {
            ownerId,
            ageMonths: context.ageMonths,
            ids: hits.map((chunk) => chunk.id),
            chunks: hits,
            message: context.query.message,
            status,
          };
          snapshots.set(id, snapshot);
        }
        const recent = await base.context(ownerId, id, false, signal);
        if (typeof recent === 'string')
          throw new KnowledgeError('CHAT_CONTEXT_REQUIRED', '知识聊天缺少消息');
        return {
          ...recent,
          ageMonths: snapshot.ageMonths,
          knowledgeStatus: snapshot.status,
          knowledge: structuredClone(snapshot.chunks),
        };
      } catch (error) {
        if (signal.aborted) {
          snapshots.delete(id);
          throw signal.reason;
        }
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
      if (
        row.inputText === null ||
        (weatherEnabled && isWeatherOnly(row.inputText, row.mode))
      )
        return change ? base.check(ownerId, id, change) : row;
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
          if (
            !isKnowledgeChatAnswer(change.result) ||
            change.result.knowledgeProvided !== snapshot.ids.length > 0 ||
            change.result.retrievalStatus !== snapshot.status ||
            change.result.citations.some(
              (citation) => !snapshot.ids.includes(citation.referenceId),
            )
          )
            throw new KnowledgeError(
              'INVALID_SOURCE_SNAPSHOT',
              '摘录结果与本轮快照不一致',
            );
          if (!snapshot.ids.length) {
            const row = await base.check(ownerId, id, change);
            if (!active(row.status)) snapshots.delete(id);
            return row;
          }
          checked = await knowledge.commitWithCitations(
            snapshot.ids,
            snapshot.ids,
            snapshot.ageMonths,
            async (tx) => {
              if (
                (await completeShortCards(tx, snapshot.chunks)).length !==
                snapshot.chunks.length
              )
                throw new KnowledgeError(
                  'INVALID_SOURCE_SNAPSHOT',
                  '完整资料资格已变化',
                );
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
                    version: 'knowledge-v1',
                    purposes,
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
            purposes,
          );
        } else {
          if (!snapshot.ids.length) {
            const row = await base.check(ownerId, id, change);
            if (!active(row.status)) snapshots.delete(id);
            return row;
          }
          await knowledge.citations(
            snapshot.ids,
            snapshot.ids,
            snapshot.ageMonths,
            purposes,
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
