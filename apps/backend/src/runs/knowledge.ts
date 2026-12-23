import { ageConflict } from '../knowledge/answer-boundaries.js';
import type { ActivityReporter } from './activity.js';
import { waitWithAbort } from './abort.js';
import {
  activeRunStatuses,
  isKnowledgeChatAnswer,
  getChatInputNotices,
  type RetrievalStatus,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { lockKnowledgeMutation } from '../knowledge/mutation-lock.js';
import { retrieveKnowledge } from '../knowledge/pipeline.js';
import { requiredKnowledgePurposes } from '../knowledge/usage-policy.js';
import type { KnowledgeServices } from '../knowledge/clients.js';
import { KnowledgeError } from '../knowledge/errors.js';
import type { KnowledgeChunk } from '../knowledge/chunks.js';
import type { RunRepository } from './repository.js';
import {
  discoveryEvidence,
  verifySnapshot,
} from '../knowledge/admin/evidence.js';
import { runKnowledge } from '../db/schema.js';
import { UpstreamError, upstreamReason } from '../models/upstream.js';
import { isWeatherOnly } from '../weather/request-scope.js';
import type { ModelConfig } from '../models/config.js';
import { SummaryError } from '../context/summary.js';
import { needsWeather } from '../agent/weather-loop.js';
import type { RetrievalQuery } from './retrieval-query.js';
import {
  selectSubtopicEvidence,
  splitKnowledgeSubtopics,
  SubtopicBudget,
  type SubtopicEvidence,
} from './subtopics.js';

type Snapshot = {
  ownerId: string;
  ageMonths: number | null;
  ids: string[];
  chunks: KnowledgeChunk[];
  message: string;
  status: RetrievalStatus;
  subtopics?: SubtopicEvidence;
};

const active = (status: string) =>
  (activeRunStatuses as readonly string[]).includes(status);

const temporaryFailure = (error: unknown) =>
  error instanceof UpstreamError &&
  ['network', 'busy'].includes(error.category);

export function withKnowledge(
  db: Database,
  base: RunRepository,
  services: KnowledgeServices,
  weatherEnabled = false,
  options?: Pick<
    ModelConfig,
    'knowledgeSubtopicsEnabled' | 'contextSummaryEnabled'
  >,
): RunRepository {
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
        let recent: Awaited<ReturnType<RunRepository['context']>> | undefined;
        if (!snapshot) {
          const context = await base.retrievalContext(ownerId, id, signal);
          let hits: KnowledgeChunk[] = [];
          let status: RetrievalStatus = 'matched';
          let subtopics: SubtopicEvidence | undefined;
          const safety = getChatInputNotices(row.inputText).some(
            (notice) => notice.kind === 'safety',
          );
          const split =
            options?.knowledgeSubtopicsEnabled &&
            (row.mode === 'google' || row.mode === 'remote') &&
            context.ageMonths !== null &&
            !safety &&
            services.profile?.provider === 'google' &&
            !services.rerank
              ? splitKnowledgeSubtopics(context.query)
              : undefined;
          const budget = split
            ? new SubtopicBudget(row.deadline.getTime())
            : undefined;

          const retrieve = async (
            query: RetrievalQuery,
            querySignal: AbortSignal,
            laterQueries: number,
          ) => {
            const scores = new Map<string, number>();

            const guard = async () => {
              querySignal.throwIfAborted();
              const checked = await base.check(ownerId, id);
              if (!active(checked.status))
                throw new KnowledgeError('RUN_INACTIVE', '本轮运行已结束');
              querySignal.throwIfAborted();
            };

            const search = async () => {
              try {
                const ref = query === context.query ? row.discoveryRef : null;
                if (ref && context.ageMonths !== null) {
                  const article = await discoveryEvidence(
                    db,
                    services,
                    context.ageMonths,
                    ref,
                    query.message,
                  );
                  if (article)
                    return [{ ...article, discovery: 'selected' as const }];
                }
                const results: KnowledgeChunk[] = await waitWithAbort(
                  () =>
                    retrieveKnowledge(
                      db,
                      services,
                      query,
                      context.ageMonths,
                      querySignal,
                      guard,
                      (selected) =>
                        selected.forEach(({ id, score }) =>
                          scores.set(id, score),
                        ),
                      activity,
                      budget?.forQuery(laterQueries, guard),
                    ),
                  querySignal,
                );
                if (ref && results[0])
                  results[0] = { ...results[0], discovery: 'fallback' };
                return results;
              } catch (error) {
                if (
                  error instanceof KnowledgeError &&
                  error.code === 'NO_KNOWLEDGE'
                )
                  return [];
                throw error;
              }
            };

            const chunks = activity
              ? await activity.run('retrieving', search, (value) => ({
                  status: value.length ? 'succeeded' : 'empty',
                  summary: value.length
                    ? `找到 ${value.length} 条可参考资料`
                    : '未找到直接相关资料',
                }))
              : await search();
            return { chunks, scores };
          };

          if (safety) status = 'skipped';
          else if (context.ageMonths === null) status = 'age_unknown';
          else if (ageConflict(row.inputText, context.ageMonths))
            status = 'age_conflict';
          else {
            try {
              hits = (await retrieve(context.query, signal, 0)).chunks;
              if (!hits.length) status = 'empty';
            } catch (error) {
              signal.throwIfAborted();
              if (temporaryFailure(error)) status = 'unavailable';
              else throw error;
            }
          }
          if (
            status === 'empty' &&
            split &&
            budget &&
            budget.remainingTime() > 0
          ) {
            recent = await base.context(ownerId, id, false, signal);
            let summaryNeeded = false;
            if (options?.contextSummaryEnabled) {
              try {
                summaryNeeded =
                  (await base.summaryContext(ownerId, id)).state?.write ??
                  false;
              } catch (error) {
                if (!(error instanceof SummaryError)) throw error;
                // 保留生成入口对既有摘要错误的终态处理。
                summaryNeeded = true;
              }
            }
            const time = budget.remainingTime();
            if (
              typeof recent !== 'string' &&
              (!weatherEnabled || !needsWeather(recent)) &&
              !summaryNeeded &&
              time > 0
            ) {
              const deadline = AbortSignal.timeout(time);
              const querySignal = AbortSignal.any([signal, deadline]);
              try {
                const first = await retrieve(split[0], querySignal, 1);
                const second = await retrieve(split[1], querySignal, 0);
                querySignal.throwIfAborted();
                const result = selectSubtopicEvidence(split, [first, second]);
                hits = result.chunks;
                subtopics = result.subtopics;
                if (hits.length) status = 'matched';
              } catch (error) {
                signal.throwIfAborted();
                if (
                  error === deadline.reason ||
                  temporaryFailure(error) ||
                  (error instanceof KnowledgeError &&
                    error.code === 'SUBTOPIC_BUDGET')
                )
                  status = 'unavailable';
                else throw error;
              }
            }
          }
          snapshot = {
            ownerId,
            ageMonths: context.ageMonths,
            ids: hits.map((chunk) => chunk.id),
            chunks: hits,
            message: context.query.message,
            status,
            ...(subtopics && { subtopics }),
          };
          snapshots.set(id, snapshot);
        }
        recent ??= await base.context(ownerId, id, false, signal);
        if (typeof recent === 'string')
          throw new KnowledgeError('CHAT_CONTEXT_REQUIRED', '知识聊天缺少消息');
        if (snapshot.ids.length)
          await verifySnapshot(
            db,
            snapshot.chunks,
            snapshot.ageMonths,
            services,
          );
        return {
          ...recent,
          ageMonths: snapshot.ageMonths,
          knowledgeStatus: snapshot.status,
          knowledge: structuredClone(snapshot.chunks),
          ...(snapshot.subtopics && {
            knowledgeSubtopics: structuredClone(snapshot.subtopics),
          }),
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
          checked = await db.transaction(async (tx) => {
            await lockKnowledgeMutation(tx);
            await verifySnapshot(
              tx,
              snapshot.chunks,
              snapshot.ageMonths,
              services,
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
          });
        } else {
          if (!snapshot.ids.length) {
            const row = await base.check(ownerId, id, change);
            if (!active(row.status)) snapshots.delete(id);
            return row;
          }
          await verifySnapshot(
            db,
            snapshot.chunks,
            snapshot.ageMonths,
            services,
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
