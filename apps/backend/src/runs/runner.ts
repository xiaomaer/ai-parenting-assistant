import { localCareExample, discoveryPlan } from '../knowledge/answer-prompt.js';
import {
  finalAnswerIssue,
  needsReturnPromise,
  publicationIssue,
  returnReminder,
} from '../knowledge/publication.js';
import {
  professionalGuidance,
  mealClarification,
  policyGuidance,
  correctionFallback,
} from '../knowledge/answer-boundaries.js';
import { CitationIssue, PublicationIssue } from './citation-coverage.js';
import { detailFailure } from '../knowledge/claim-checks.js';
import { ActivityTracker } from './activity-tracker.js';
import { waitWithAbort } from './abort.js';
import { CitationParser, SubtopicCitationParser } from './citations.js';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { APICallError } from 'ai';
import {
  activeRunStatuses,
  answerText,
  getChatInputNotices,
  urgentSafetyNotice,
  encodeStreamEvent,
  isBlockContent,
  type AnswerBlock,
  type KnowledgeChatAnswer,
  type RunActivity,
  type RunResult,
  type RunReason,
  type StreamEvent,
  type TerminalRunStatus,
} from '@parenting/contracts';
import type { ModelAdapter, ModelUsage } from '../models/models.js';
import { RunError, type RunRepository } from './repository.js';
import {
  RetryableStreamError,
  UpstreamError,
  upstreamReason,
} from '../models/upstream.js';
import type { runs } from '../db/schema.js';
import { needsWeather } from '../agent/weather-loop.js';
import { isWeatherOnly } from '../weather/request-scope.js';
import { MemoryInputLimitError } from '../memories/context.js';
import {
  SummaryError,
  buildSummaryRequest,
  rebuildSummary,
  type SummaryState,
} from '../context/summary.js';

type RunRow = typeof runs.$inferSelect;
type Payload = StreamEvent extends infer E
  ? E extends StreamEvent
    ? Omit<
        E,
        | 'protocolVersion'
        | 'runId'
        | 'seq'
        | 'conversationVersion'
        | 'contextVersion'
      >
    : never
  : never;
class RunStopped extends Error {
  constructor(
    public reason: RunReason,
    public status: TerminalRunStatus,
  ) {
    super(reason);
  }
}

export function checkBlock(value: unknown) {
  return (
    isBlockContent(value) &&
    Object.keys(value).every((key) =>
      ['type', 'text', 'citationIds', 'appliesTo'].includes(key),
    ) &&
    checkText(value.text)
  );
}

export const checkText = (text: string) =>
  text.length <= 10000 && !/<\/?[a-z][^>]*>/i.test(text);

async function collectDiscoveryAdvice(
  iterator: AsyncIterator<unknown>,
  signal: AbortSignal,
) {
  let draft = '';
  for (;;) {
    signal.throwIfAborted();
    const item = await iterator.next();
    if (item.done) break;
    const part = item.value;
    if (part && typeof part === 'object' && 'reasoningDelta' in part) continue;
    if (
      !part ||
      typeof part !== 'object' ||
      !('delta' in part) ||
      typeof part.delta !== 'string' ||
      !checkText(draft + part.delta)
    )
      throw new RunStopped('CHECK_FAILED', 'rejected');
    draft += part.delta;
  }
  return draft.trim().replace(/^通用建议[：:]\s*/u, '');
}

const runMissing = (error: unknown) =>
  error instanceof RunError && error.statusCode === 404;

export function createRunner(
  repository: RunRepository,
  model: ModelAdapter,
  knowledgeEnabled = false,
  options = { contextSummaryEnabled: false, weatherEnabled: false },
) {
  const controllers = new Map<
    string,
    { controller: AbortController; ownerId: string }
  >();

  function abort(
    id: string,
    reason: RunReason,
    status: TerminalRunStatus = 'cancelled',
  ) {
    controllers.get(id)?.controller.abort(new RunStopped(reason, status));
  }

  return {
    abort,
    async close() {
      await Promise.all(
        [...controllers].map(async ([id, { controller, ownerId }]) => {
          controller.abort(new RunStopped('SERVER_SHUTDOWN', 'failed'));
          await repository
            .stop(ownerId, id, 'SERVER_SHUTDOWN', 'failed')
            .catch((error: unknown) => {
              if (!runMissing(error)) throw error;
            });
        }),
      );
    },
    async *stream(initial: RunRow): AsyncGenerator<string> {
      const { id, ownerId } = initial;

      async function guardFinalPublication() {
        if (
          !(await repository.canPublishFinal(
            ownerId,
            initial.conversationId,
            initial.conversationVersion,
            initial.actionContext?.actionId,
            initial.memoryContext,
          ))
        )
          throw new RunStopped('CONTEXT_CHANGED', 'rejected');
      }

      const controller = new AbortController();
      controllers.set(id, { controller, ownerId });
      const signal = controller.signal;
      const timeout = setTimeout(
        () => controller.abort(new RunStopped('TIMEOUT', 'failed')),
        Math.max(1, initial.deadline.getTime() - Date.now()),
      );
      let checking = false;

      const guard = async (change?: Parameters<RunRepository['check']>[2]) => {
        signal.throwIfAborted();
        const row = await repository.check(ownerId, id, change);
        if (
          !(activeRunStatuses as readonly string[]).includes(row.status) &&
          row.status !== 'completed'
        )
          throw new RunStopped(
            row.reason ?? 'INTERRUPTED',
            row.status as TerminalRunStatus,
          );
        signal.throwIfAborted();
        return row;
      };

      const poll = setInterval(() => {
        if (checking || signal.aborted) return;
        checking = true;
        void guard()
          .catch((error) => controller.abort(error))
          .finally(() => {
            checking = false;
          });
      }, 250);
      let seq = 0;

      const event = (payload: Payload) =>
        encodeStreamEvent({
          ...payload,
          protocolVersion:
            (initial.mode === 'google' || initial.mode === 'remote') &&
            initial.inputText !== null
              ? 3
              : 2,
          runId: id,
          seq: ++seq,
          conversationVersion: initial.conversationVersion,
          contextVersion: initial.contextVersion,
        } as StreamEvent);

      const blocks: AnswerBlock[] = [];
      let text = '';
      let claimText = '';
      let reasoning = '';
      let hasDeltas = false;
      let iterator: AsyncIterator<unknown> | undefined;
      let summary: SummaryState | undefined;
      let requests = 1;
      let requestLimit = 3;
      const totalUsage: ModelUsage = { inputTokens: 0, outputTokens: 0 };

      const recordUsage = async (usage: ModelUsage) => {
        for (const key of ['inputTokens', 'outputTokens'] as const)
          totalUsage[key] =
            totalUsage[key] === null || usage[key] === null
              ? null
              : totalUsage[key] + usage[key];
        await repository.usage(ownerId, id, totalUsage);
      };

      const reserveAdditional = async () => {
        await guard();
        if (requests >= requestLimit)
          throw new RunStopped('UPSTREAM_LIMITED', 'limited');
        try {
          await repository.reserveRetry(ownerId, id);
          requests++;
        } catch (error) {
          const stopped = new RunStopped(
            error instanceof RunError && error.statusCode === 429
              ? 'UPSTREAM_LIMITED'
              : 'INTERRUPTED',
            error instanceof RunError && error.statusCode === 429
              ? 'limited'
              : 'failed',
          );
          controller.abort(stopped);
          throw stopped;
        }
        await guard();
      };

      try {
        yield event({
          type: 'run.started',
          operationId: initial.operationId,
          mode: initial.mode,
        });
        await guard();
        const deferredQuota = knowledgeEnabled && initial.inputText !== null;
        const knowledgeMode =
          deferredQuota &&
          !(
            options.weatherEnabled &&
            isWeatherOnly(initial.inputText, initial.mode)
          );
        yield event({
          type: 'run.progress',
          phase: knowledgeMode ? 'retrieving' : 'generating',
        });
        const tracker = new ActivityTracker(
          repository,
          ownerId,
          id,
          () => guard(),
          initial.activity,
        );

        async function* observed<T>(
          operation: () => Promise<T>,
        ): AsyncGenerator<string, T> {
          const operationStream = tracker.observe(() =>
            waitWithAbort(operation, signal),
          );
          for (;;) {
            const next = await operationStream.next();
            if (next.done) return next.value;
            yield event({ type: 'run.activity', activity: next.value });
          }
        }

        const context = yield* observed(() =>
          repository.context(ownerId, id, false, signal, tracker),
        );
        await guard();
        const safety = getChatInputNotices(initial.inputText ?? '').some(
          (notice) => notice.kind === 'safety',
        );
        const subtopics =
          typeof context === 'string' ? undefined : context.knowledgeSubtopics;
        const status =
          typeof context === 'string' ? undefined : context.knowledgeStatus;
        const general =
          status === 'empty' ||
          status === 'unavailable' ||
          status === 'age_unknown';
        const weather =
          typeof context !== 'string' &&
          options.weatherEnabled &&
          needsWeather(context);
        const example =
          knowledgeMode &&
          !weather &&
          !safety &&
          !subtopics &&
          status === 'matched' &&
          typeof context !== 'string'
            ? localCareExample(
                context.messages.at(-1)?.content ?? '',
                context.knowledge ?? [],
                context.messages.filter((m) => m.role === 'user').at(-2)
                  ?.content,
              )
            : undefined;
        const guidance = general
          ? (professionalGuidance(initial.inputText ?? '') ??
            (!weather && !subtopics
              ? ((status === 'age_unknown'
                  ? mealClarification(initial.inputText ?? '')
                  : undefined) ?? policyGuidance(initial.inputText ?? ''))
              : undefined))
          : undefined;
        let fixedReply =
          typeof context !== 'string' && status === 'age_conflict'
            ? `本次会话固定为 ${context.ageMonths}个月。请确认你想问的是哪位孩子、多大了。如果要更换孩子或月龄，请用正确的背景发起新问题。`
            : guidance
              ? '通用建议：' + guidance
              : undefined;
        if (
          status === 'skipped' &&
          safety &&
          /(?:打|伤害)(?:孩子|宝宝|婴儿)/u.test(initial.inputText ?? '')
        )
          fixedReply =
            urgentSafetyNotice.text +
            '请立即联系能到场的可信成年人接手照护，确认有人接手，别让孩子独处。';
        const localAnswer =
          !!fixedReply || subtopics?.every((topic) => topic === null);

        const createParser = () =>
          knowledgeMode && typeof context !== 'string'
            ? subtopics
              ? new SubtopicCitationParser(
                  (context.knowledge ?? []).map((chunk) => chunk.id),
                  subtopics,
                )
              : new CitationParser(
                  (context.knowledge ?? []).map((chunk) => chunk.id),
                  !weather && !safety && context.knowledgeStatus === 'matched'
                    ? context.knowledge?.map((chunk) => chunk.text)
                    : undefined,
                  general && !fixedReply && !weather,
                )
            : null;

        if (deferredQuota && !localAnswer)
          await repository.reserveRetry(ownerId, id);
        if (weather) requestLimit = 4;
        if (
          options.contextSummaryEnabled &&
          !fixedReply &&
          !subtopics &&
          initial.inputText !== null &&
          typeof context !== 'string' &&
          !safety
        ) {
          const prepared = await waitWithAbort(
            () => repository.summaryContext(ownerId, id),
            signal,
          );
          await guard();
          if (prepared.state) {
            summary = prepared.state;
            if (summary.write) {
              const request = buildSummaryRequest(
                summary.sources,
                initial.inputText!,
              );
              if (!model.summarize) throw new SummaryError();
              requestLimit = 4;
              const summarySignal = AbortSignal.any([
                signal,
                AbortSignal.timeout(15000),
              ]);
              yield event({ type: 'run.progress', phase: 'summarizing' });
              try {
                await guard();
                const selected = yield* observed(() =>
                  tracker.run('summarizing', () =>
                    waitWithAbort(
                      () =>
                        model.summarize!(
                          request,
                          summarySignal,
                          recordUsage,
                          id,
                          guard,
                        ),
                      summarySignal,
                    ),
                  ),
                );
                await guard();
                summary.items = rebuildSummary(selected, summary.sources);
              } catch (error) {
                signal.throwIfAborted();
                if (
                  error instanceof RunStopped ||
                  (error instanceof UpstreamError &&
                    error.category === 'limited')
                )
                  throw error;
                throw new SummaryError();
              }
              await reserveAdditional();
              yield event({ type: 'run.progress', phase: 'generating' });
            }
            const excerpts = summary.items.filter(
              (item) => !prepared.recentIds.includes(item.sourceRunId),
            );
            if (excerpts.length)
              context.contextSummary = excerpts.map(({ kind, text }) => ({
                kind,
                text,
              }));
          }
        }
        let generating: RunActivity | undefined;
        let awaitingWeatherAnswer = false;
        let modelStarted = false;
        let recoveringStream = false;
        let discovery =
          knowledgeMode &&
          !localAnswer &&
          !weather &&
          !safety &&
          !subtopics &&
          typeof context !== 'string' &&
          status === 'matched'
            ? discoveryPlan(
                initial.inputText ?? '',
                context.knowledge?.[0],
                context.ageMonths,
                example,
              )
            : undefined;
        let citations = createParser();
        // 先核验本轮固定引文，后续仅重试未展示的建议。
        let prefix = '';
        if (
          discovery &&
          citations instanceof CitationParser &&
          typeof context !== 'string'
        ) {
          try {
            citations.push(discovery.sentence + '[cite:K1]', true);
            prefix = citations.text;
          } catch (error) {
            if (!(error instanceof CitationIssue)) throw error;
          }
          if (
            !prefix ||
            !checkText(prefix) ||
            publicationIssue(prefix, false) ||
            citations.citations.length !== 1 ||
            detailFailure(prefix, citations.citations, context.knowledge!) ||
            finalAnswerIssue(
              prefix,
              [initial.inputText!],
              context.knowledge!,
              context.ageMonths,
            )
          ) {
            // 原句无法独立作答时，在发布前交回常规的资料问答流程。
            discovery = undefined;
            citations = createParser();
          }
        }

        // 只限制模型等待。原文核验、用户取消与整轮截止仍使用外层信号。
        let modelSignal = signal;
        let startGeneration:
          ((correction?: string) => AsyncIterator<unknown>) | undefined;
        if (!localAnswer) {
          if (!weather)
            generating = yield* observed(() => tracker.start('generating'));
          const input =
            subtopics && typeof context !== 'string'
              ? {
                  ageMonths: context.ageMonths,
                  knowledge: context.knowledge ?? [],
                  knowledgeStatus: 'matched' as const,
                  knowledgeSubtopics: subtopics,
                  messages: [
                    {
                      role: 'user' as const,
                      content: JSON.stringify(
                        subtopics.flatMap((topic, index) =>
                          topic
                            ? [
                                {
                                  number: index + 1,
                                  question: topic.question,
                                },
                              ]
                            : [],
                        ),
                      ),
                    },
                  ],
                }
              : context;
          const memoryText =
            typeof input !== 'string' && initial.memoryContext && !safety
              ? await repository.answerMemory(ownerId, id)
              : undefined;
          if (initial.memoryContext) await guard();
          const modelInput =
            typeof input !== 'string' && (memoryText || example || discovery)
              ? {
                  ...input,
                  ...(memoryText && { memoryText }),
                  ...(example && !discovery && { evidenceOnly: true }),
                  ...(discovery && { discoverySentence: discovery.sentence }),
                }
              : input;
          const allowRecovery =
            !weather && !safety && !subtopics && typeof modelInput !== 'string';
          if (discovery)
            modelSignal = AbortSignal.any([
              signal,
              AbortSignal.timeout(15_000),
            ]);
          startGeneration = (correction?: string) =>
            model
              .generate(
                correction && typeof modelInput !== 'string'
                  ? { ...modelInput, citationCorrection: correction }
                  : modelInput,
                modelSignal,
                recordUsage,
                {
                  runId: id,
                  ...(allowRecovery &&
                    !correction && {
                      streamRecovery: recoveringStream
                        ? ('retry' as const)
                        : ('eligible' as const),
                    }),
                  guard,
                  beforeRetry: async () => {
                    modelSignal.throwIfAborted();
                    if (correction || (subtopics && modelStarted))
                      throw new RunStopped('UPSTREAM_ERROR', 'failed');
                    await reserveAdditional();
                  },
                  activity: tracker,
                  ...(weather && {
                    weatherPlanningLimit: requestLimit - requests,
                  }),
                },
              )
              [Symbol.asyncIterator]();
        }

        async function* reveal(value: string) {
          for (const { segment } of new Intl.Segmenter('zh', {
            granularity: 'grapheme',
          }).segment(value)) {
            await guard();
            yield event({
              type: 'answer.delta',
              answerVersion: 1,
              delta: segment,
            });
            await delay(12, undefined, { signal });
          }
        }

        let correction: string | undefined;
        let recoveryText: string | undefined;
        for (;;) {
          if (fixedReply) {
            if (!checkText(fixedReply) || publicationIssue(fixedReply, true))
              throw new RunStopped('CHECK_FAILED', 'rejected');
            await guard({ status: 'streaming' });
            text = fixedReply;
            hasDeltas = true;
            yield event({
              type: 'answer.delta',
              answerVersion: 1,
              delta: text,
            });
          }
          iterator = recoveryText ? undefined : startGeneration?.(correction);
          try {
            if (discovery && citations) {
              const source = iterator;
              const pending = source
                ? waitWithAbort(
                    () => collectDiscoveryAdvice(source, modelSignal),
                    modelSignal,
                  )
                : Promise.resolve(recoveryText!);
              // 引文展示期间也立即观察生成失败，避免未处理的拒绝。
              const outcome = pending.then(
                (advice) => ({ advice }),
                (error: unknown) => ({ error }),
              );
              if (!hasDeltas) {
                await guard({ status: 'streaming' });
                hasDeltas = true;
                yield* reveal(discovery.sentence);
                await guard();
                yield event({
                  type: 'answer.delta',
                  answerVersion: 1,
                  delta: prefix.slice(discovery.sentence.length),
                });
                yield event({
                  type: 'answer.citation',
                  answerVersion: 1,
                  citation: citations.citations[0]!,
                });
              }
              const result = yield* observed(() => outcome);
              if ('error' in result) throw result.error;
              const advice = result.advice;
              if (
                !advice ||
                /\[cite:|\[\d+\]|\n|资料中没有说明/u.test(advice) ||
                advice.includes(discovery.sentence)
              )
                throw new PublicationIssue(
                  '请只提供一段切合问题的建议，不复述资料或添加引用',
                );
              text = claimText = prefix + '\n\n通用建议：' + advice;
              const problem = publicationIssue(text, false);
              if (problem) throw new PublicationIssue(problem);
              if (!checkText(text))
                throw new RunStopped('CHECK_FAILED', 'rejected');
            }
            while (iterator && !discovery) {
              const item = yield* observed(() => iterator!.next());
              if (item.done) break;
              modelStarted = true;
              generating ??= yield* observed(() => tracker.start('generating'));
              if (
                item.value &&
                typeof item.value === 'object' &&
                'reasoningDelta' in item.value
              ) {
                if (subtopics) continue;
                const delta = item.value.reasoningDelta;
                if (
                  typeof delta !== 'string' ||
                  !delta.length ||
                  delta.length > 2000 ||
                  !checkText(reasoning + delta)
                )
                  throw new RunStopped('CHECK_FAILED', 'rejected');
                await guard();
                reasoning += delta;
                yield event({
                  type: 'reasoning.delta',
                  answerVersion: 1,
                  delta,
                });
                continue;
              }
              if (
                item.value &&
                typeof item.value === 'object' &&
                'delta' in item.value
              ) {
                const raw = item.value.delta;
                const waiting =
                  'weatherPrelude' in item.value &&
                  item.value.weatherPrelude === true;
                const weatherFact =
                  'weatherFact' in item.value &&
                  item.value.weatherFact === true;
                if (
                  blocks.length ||
                  typeof raw !== 'string' ||
                  !raw.length ||
                  raw.length > 2000 ||
                  !checkText(raw)
                )
                  throw new RunStopped('CHECK_FAILED', 'rejected');
                let parts;
                try {
                  parts = citations
                    ? citations.push(raw, false, undefined, weatherFact)
                    : [{ delta: raw }];
                } catch (error) {
                  if (error instanceof CitationIssue) throw error;
                  throw new RunStopped('CHECK_FAILED', 'rejected');
                }
                for (const part of parts) {
                  await guard({ status: 'streaming' });
                  if ('citation' in part)
                    yield event({
                      type: 'answer.citation',
                      answerVersion: 1,
                      citation: part.citation,
                    });
                  else {
                    if (!checkText(text + part.delta))
                      throw new RunStopped('CHECK_FAILED', 'rejected');
                    if (waiting !== awaitingWeatherAnswer) {
                      awaitingWeatherAnswer = waiting;
                      yield event({
                        type: 'run.progress',
                        phase: waiting
                          ? 'answering_after_weather'
                          : 'generating',
                      });
                    }
                    hasDeltas = true;
                    text += part.delta;
                    // 仅屏蔽服务端天气数据，保留原有 UTF-16 引用偏移。
                    if (citations)
                      claimText += weatherFact
                        ? ' '.repeat(part.delta.length)
                        : part.delta;
                    yield event({
                      type: 'answer.delta',
                      answerVersion: 1,
                      delta: part.delta,
                    });
                  }
                }
                continue;
              }
              if (
                subtopics ||
                hasDeltas ||
                blocks.length >= 8 ||
                !checkBlock(item.value)
              )
                throw new RunStopped('CHECK_FAILED', 'rejected');
              await guard({ status: 'streaming' });
              const block: AnswerBlock = {
                ...(item.value as AnswerBlock),
                blockId: randomUUID(),
                order: blocks.length + 1,
              };
              blocks.push(block);
              yield event({ type: 'answer.block', answerVersion: 1, block });
            }
            if (citations && !discovery) {
              let tail;
              try {
                tail = citations.push('', true);
              } catch (error) {
                if (error instanceof CitationIssue) throw error;
                throw new RunStopped('CHECK_FAILED', 'rejected');
              }
              for (const part of tail) {
                await guard({ status: 'streaming' });
                if ('delta' in part) {
                  if (!checkText(text + part.delta))
                    throw new RunStopped('CHECK_FAILED', 'rejected');
                  text += part.delta;
                  claimText += part.delta;
                  hasDeltas = true;
                  yield event({
                    type: 'answer.delta',
                    answerVersion: 1,
                    delta: part.delta,
                  });
                } else
                  yield event({
                    type: 'answer.citation',
                    answerVersion: 1,
                    citation: part.citation,
                  });
              }
              if (!checkText(text))
                throw new RunStopped('CHECK_FAILED', 'rejected');
            }
            if (
              example &&
              !discovery &&
              citations &&
              typeof context !== 'string'
            ) {
              const first = citations.citations[0];
              if (
                !first ||
                !/\p{L}/u.test(text.slice(0, first.start)) ||
                text.includes('通用建议')
              )
                throw new CitationIssue('只保留有引用的资料原句，不另写建议');
              const issue = detailFailure(
                claimText,
                citations.citations,
                context.knowledge!,
              );
              if (issue)
                throw new CitationIssue(issue.reason, issue.diagnostic);
              // 不能让追加的示范掩盖有据段末尾悬空的冒号或未完的例子。
              const incomplete = finalAnswerIssue(
                text,
                context.messages
                  .filter((m) => m.role === 'user')
                  .map((m) => m.content),
                context.knowledge!,
              );
              if (incomplete) throw new PublicationIssue(incomplete);
              const delta = '\n\n通用建议：' + example;
              const problem = publicationIssue(text + delta, false);
              if (problem) throw new PublicationIssue(problem);
              if (!checkText(text + delta))
                throw new RunStopped('CHECK_FAILED', 'rejected');
              await guard({ status: 'streaming' });
              text += delta;
              claimText += delta;
              yield event({ type: 'answer.delta', answerVersion: 1, delta });
            }
            await guard({ status: 'validating' });
            yield event({ type: 'run.progress', phase: 'validating' });
            if (reasoning && !checkText(reasoning))
              throw new RunStopped('CHECK_FAILED', 'rejected');
            if (
              citations &&
              !fixedReply &&
              !safety &&
              !weather &&
              !subtopics &&
              (general || status === 'matched') &&
              typeof context !== 'string'
            ) {
              const issue = finalAnswerIssue(
                text,
                context.messages
                  .filter((m) => m.role === 'user')
                  .map((m) => m.content),
                context.knowledge ?? [],
                context.ageMonths,
              );
              if (issue) throw new PublicationIssue(issue);
            }
            if (
              citations &&
              typeof context !== 'string' &&
              context.knowledge?.length
            ) {
              const issue = detailFailure(
                claimText,
                citations.citations,
                context.knowledge,
              );
              if (issue)
                throw new CitationIssue(issue.reason, issue.diagnostic);
            }
            if (discovery) yield* reveal(text.slice(prefix.length));
            break;
          } catch (error) {
            signal.throwIfAborted();
            const timedOut =
              !recoveryText &&
              modelSignal.aborted &&
              error === modelSignal.reason;
            recoveringStream = error instanceof RetryableStreamError;
            let fallback = false;
            if (timedOut) {
              await guard();
              recoveryText = discovery?.fallback;
            } else if (!recoveringStream) {
              if (!(error instanceof CitationIssue)) throw error;
              if (recoveryText)
                throw new RunStopped('CHECK_FAILED', 'rejected');
              console.warn(
                JSON.stringify({
                  event: 'knowledge.check_failed',
                  diagnostic: error.diagnostic,
                  reason: error.message,
                  attempt: correction ? 2 : 1,
                }),
              );
              if (correction) recoveryText = discovery?.fallback;
              fallback =
                !!correction && general && error instanceof PublicationIssue;
              const localRetry = fallback || !!recoveryText;
              if (
                (correction && !localRetry) ||
                !startGeneration ||
                weather ||
                safety ||
                subtopics ||
                typeof context === 'string' ||
                (!general &&
                  (status !== 'matched' || !context.knowledge?.length)) ||
                (!localRetry && requests >= requestLimit)
              )
                throw new RunStopped('CHECK_FAILED', 'rejected');
              correction = error.message;
              // 覆盖检查先于终答核对。一次纠正同时保留资料中的履约条件。
              if (
                correction === '缺标句没有唯一完整依据' &&
                needsReturnPromise(
                  initial.inputText ?? '',
                  context.knowledge ?? [],
                )
              )
                correction += '。' + returnReminder;
            }
            if (
              !discovery &&
              (!timedOut || hasDeltas || reasoning || blocks.length)
            )
              yield event({
                type: 'answer.retract',
                answerVersion: 1,
                blockIds: blocks.map((block) => block.blockId),
                reason: timedOut
                  ? 'TIMEOUT'
                  : recoveringStream
                    ? 'UPSTREAM_RESPONSE_ERROR'
                    : 'CHECK_FAILED',
              });
            text = claimText = reasoning = '';
            blocks.length = 0;
            if (!discovery) {
              hasDeltas = false;
              citations = createParser();
            }
            const previous = iterator;
            if (previous?.return) {
              const closing = previous.return();
              if (modelSignal.aborted) void closing.catch(() => {});
              else
                try {
                  await waitWithAbort(() => closing, modelSignal);
                } catch (closeError) {
                  signal.throwIfAborted();
                  if (!modelSignal.aborted) throw closeError;
                  recoveryText = discovery?.fallback;
                }
            }
            if (recoveryText) continue;
            if (fallback) {
              fixedReply =
                '通用建议：' + correctionFallback(initial.inputText ?? '');
              startGeneration = undefined;
              continue;
            }
            await reserveAdditional();
            if (!discovery)
              yield event({ type: 'run.progress', phase: 'correcting' });
            await guard();
          }
        }
        if (hasDeltas) {
          if (!text.trim() || !checkText(text))
            throw new RunStopped('CHECK_FAILED', 'rejected');
          // 保留原始 Markdown；块仅是最终结果的有界存储切片。
          let slice = '';

          const append = () =>
            blocks.push({
              blockId: randomUUID(),
              order: blocks.length + 1,
              type: 'context',
              text: slice,
              citationIds: [],
              appliesTo: 'general',
            });

          for (const character of text) {
            if (slice.length + character.length > 2000) {
              append();
              slice = '';
            }
            slice += character;
          }
          if (slice) append();
        }
        if (
          !blocks.length ||
          new Set(blocks.map((block) => block.text.trim())).size !==
            blocks.length ||
          blocks.reduce((size, block) => size + block.text.length, 0) > 10000
        )
          throw new RunStopped('CHECK_FAILED', 'rejected');
        const prototype = {
          ...(hasDeltas ? { text } : {}),
          ...(reasoning.trim() ? { reasoning } : {}),
          messageId: randomUUID(),
          blocks,
          answerType: 'prototype' as const,
          prototype: true as const,
          saveAllowed: false as const,
        };
        const result: RunResult =
          citations && typeof context !== 'string'
            ? ({
                messageId: prototype.messageId,
                answerType: 'knowledge-chat',
                ...(initial.mode === 'google' || initial.mode === 'remote'
                  ? {
                      policyVersion: 'knowledge-enhanced-v2' as const,
                      prototype: false as const,
                      saveAllowed: true as const,
                      savePolicyVersion: 'user-confirmed-action-v1' as const,
                    }
                  : {
                      policyVersion: 'knowledge-enhanced-v1' as const,
                      prototype: true as const,
                      saveAllowed: false as const,
                    }),
                text,
                ...(reasoning.trim() ? { reasoning } : {}),
                retrievalStatus: context.knowledgeStatus!,
                knowledgeProvided: !!context.knowledge?.length,
                citations: citations.citations,
              } satisfies KnowledgeChatAnswer)
            : (initial.mode === 'google' || initial.mode === 'remote') &&
                initial.inputText !== null
              ? {
                  ...prototype,
                  answerType: 'chat',
                  formatVersion: 'chat-v1',
                  text: answerText(prototype),
                  prototype: false,
                  saveAllowed: true,
                  savePolicyVersion: 'user-confirmed-action-v1',
                }
              : prototype;
        const completed = await guard({
          result,
          ...(summary ? { summary } : {}),
        });
        if (completed.status !== 'completed' || !completed.result)
          throw new RunStopped('INTERRUPTED', 'failed');
        const finishedGenerating = completed.activity?.find(
          (item: RunActivity) => item.stepId === generating?.stepId,
        );
        if (finishedGenerating)
          yield event({ type: 'run.activity', activity: finishedGenerating });
        await guardFinalPublication();
        yield event({
          type: 'answer.final',
          answerVersion: 1,
          result: completed.result,
        });
        await guardFinalPublication();
        yield event({
          type: 'run.ended',
          status: 'completed',
          reason: 'OK',
          recovery: 'none',
        });
      } catch (error) {
        const failure: unknown = signal.aborted ? signal.reason : error;
        const cause = runMissing(failure)
          ? new RunStopped('CONTEXT_CHANGED', 'rejected')
          : failure;
        const stopped =
          cause instanceof RunStopped
            ? cause
            : cause instanceof MemoryInputLimitError
              ? new RunStopped('MEMORY_CONTEXT_TOO_LONG', 'rejected')
              : cause instanceof SummaryError
                ? new RunStopped(
                    cause.reason,
                    cause.reason === 'CONTEXT_NEEDS_INPUT'
                      ? 'rejected'
                      : 'failed',
                  )
                : cause instanceof UpstreamError
                  ? new RunStopped(
                      upstreamReason(cause),
                      cause.category === 'limited' ? 'limited' : 'failed',
                    )
                  : (cause instanceof RunError && cause.statusCode === 429) ||
                      (APICallError.isInstance(cause) &&
                        cause.statusCode === 429)
                    ? new RunStopped('UPSTREAM_LIMITED', 'limited')
                    : new RunStopped('UPSTREAM_ERROR', 'failed');
        controller.abort(stopped);
        // 存储中断时不把含 SQL / 参数的原始异常交给流框架记录。
        const stored = await repository
          .stop(ownerId, id, stopped.reason, stopped.status)
          .catch((error: unknown) =>
            runMissing(error)
              ? {
                  status: 'rejected' as const,
                  reason: 'CONTEXT_CHANGED' as const,
                }
              : { status: 'failed' as const, reason: 'INTERRUPTED' as const },
          );
        // 删除前已落库的回答仍供本地回看，旧流的公开终态独立撤回。
        const terminal =
          stored.status === 'completed'
            ? { status: stopped.status, reason: stopped.reason }
            : stored;
        if ('activity' in terminal)
          for (const item of terminal.activity ?? [])
            yield event({ type: 'run.activity', activity: item });
        if (blocks.length || hasDeltas || reasoning)
          yield event({
            type: 'answer.retract',
            answerVersion: 1,
            blockIds: blocks.map((block) => block.blockId),
            reason: terminal.reason ?? stopped.reason,
          });
        yield event({
          type: 'run.ended',
          status: terminal.status as TerminalRunStatus,
          reason: terminal.reason ?? stopped.reason,
          recovery:
            terminal.reason === 'INTERRUPTED' ? 'query' : 'new_operation',
        });
      } finally {
        clearTimeout(timeout);
        clearInterval(poll);
        controllers.delete(id);
        controller.abort();
        // 忽略 AbortSignal 的迟到上游不能阻塞响应结束；其拒绝仍被观察。
        void iterator?.return?.().catch(() => {});
      }
    },
  };
}
