import { randomUUID } from 'node:crypto';
import { APICallError } from 'ai';
import {
  activeRunStatuses,
  getChatInputNotices,
  encodeStreamEvent,
  isBlockContent,
  type AnswerBlock,
  type PrototypeAnswer,
  type RunResult,
  type RunReason,
  type StreamEvent,
  type TerminalRunStatus,
} from '@parenting/contracts';
import type { ModelAdapter, ModelUsage } from '../models/models.js';
import { RunError, type RunRepository } from './repository.js';
import { UpstreamError, upstreamReason } from '../models/upstream.js';
import type { runs } from '../db/schema.js';
import { needsWeather } from '../agent/weather-loop.js';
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

function waitWithAbort<T>(
  operation: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const aborted = () => {
      cleanup();
      reject(signal.reason);
    };

    const cleanup = () => signal.removeEventListener('abort', aborted);

    signal.addEventListener('abort', aborted, { once: true });
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return operation();
      })
      .then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (error) => {
          cleanup();
          reject(error);
        },
      );
  });
}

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
          await repository.stop(ownerId, id, 'SERVER_SHUTDOWN', 'failed');
        }),
      );
    },
    async *stream(initial: RunRow): AsyncGenerator<string> {
      const { id, ownerId } = initial;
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
          protocolVersion: 1,
          runId: id,
          seq: ++seq,
          conversationVersion: initial.conversationVersion,
          contextVersion: initial.contextVersion,
        } as StreamEvent);

      const blocks: AnswerBlock[] = [];
      let text = '';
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
        const extractive = knowledgeEnabled && initial.inputText !== null;
        yield event({
          type: 'run.progress',
          phase: extractive ? 'retrieving' : 'generating',
        });
        const context = await waitWithAbort(
          () => repository.context(ownerId, id, false, signal),
          signal,
        );
        await guard();
        if (extractive) {
          if (
            typeof context === 'string' ||
            !context.knowledge?.length ||
            context.knowledge.some(
              (chunk) =>
                !checkText(chunk.text) ||
                !checkText(chunk.title) ||
                !checkText(chunk.limitations),
            )
          )
            throw new RunStopped('CHECK_FAILED', 'rejected');
          await guard({ status: 'validating' });
          yield event({ type: 'run.progress', phase: 'validating' });
          await repository.usage(ownerId, id, {
            inputTokens: 0,
            outputTokens: 0,
          });
          const completed = await guard({
            result: {
              messageId: randomUUID(),
              answerType: 'knowledge-excerpts',
              templateVersion: 'knowledge-excerpts-v1',
              referenceIds: context.knowledge.map((chunk) => chunk.id),
              prototype: true,
              saveAllowed: false,
            },
          });
          if (completed.status !== 'completed' || !completed.result)
            throw new RunStopped('INTERRUPTED', 'failed');
          yield event({
            type: 'answer.final',
            answerVersion: 1,
            result: completed.result,
          });
          yield event({
            type: 'run.ended',
            status: 'completed',
            reason: 'OK',
            recovery: 'none',
          });
          return;
        }
        const weather =
          typeof context !== 'string' &&
          options.weatherEnabled &&
          needsWeather(context);
        if (weather) requestLimit = 4;
        if (
          options.contextSummaryEnabled &&
          !weather &&
          typeof context !== 'string' &&
          !getChatInputNotices(initial.inputText ?? '').some(
            (notice) => notice.kind === 'safety',
          )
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
                const selected = await waitWithAbort(
                  () =>
                    model.summarize!(
                      request,
                      summarySignal,
                      recordUsage,
                      id,
                      guard,
                    ),
                  summarySignal,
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
        iterator = model
          .generate(context, signal, recordUsage, {
            runId: id,
            guard,
            beforeRetry: reserveAdditional,
          })
          [Symbol.asyncIterator]();
        for (;;) {
          const item = await waitWithAbort(() => iterator!.next(), signal);
          if (item.done) break;
          if (
            item.value &&
            typeof item.value === 'object' &&
            'reasoningDelta' in item.value
          ) {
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
            yield event({ type: 'reasoning.delta', answerVersion: 1, delta });
            continue;
          }
          if (
            item.value &&
            typeof item.value === 'object' &&
            'delta' in item.value
          ) {
            const delta = item.value.delta;
            if (
              blocks.length ||
              typeof delta !== 'string' ||
              !delta.length ||
              delta.length > 2000 ||
              !checkText(text + delta)
            )
              throw new RunStopped('CHECK_FAILED', 'rejected');
            await guard({ status: 'streaming' });
            hasDeltas = true;
            text += delta;
            yield event({ type: 'answer.delta', answerVersion: 1, delta });
            continue;
          }
          if (hasDeltas || blocks.length >= 8 || !checkBlock(item.value))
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
        await guard({ status: 'validating' });
        yield event({ type: 'run.progress', phase: 'validating' });
        if (reasoning && !checkText(reasoning))
          throw new RunStopped('CHECK_FAILED', 'rejected');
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
        const result: PrototypeAnswer = {
          ...(hasDeltas ? { text } : {}),
          ...(reasoning.trim() ? { reasoning } : {}),
          messageId: randomUUID(),
          blocks,
          answerType: 'prototype',
          prototype: true,
          saveAllowed: false,
        };
        const completed = await guard({
          result,
          ...(summary ? { summary } : {}),
        });
        if (completed.status !== 'completed' || !completed.result)
          throw new RunStopped('INTERRUPTED', 'failed');
        yield event({
          type: 'answer.final',
          answerVersion: 1,
          result: completed.result,
        });
        yield event({
          type: 'run.ended',
          status: 'completed',
          reason: 'OK',
          recovery: 'none',
        });
      } catch (error) {
        const cause: unknown = signal.aborted ? signal.reason : error;
        const stopped =
          cause instanceof RunStopped
            ? cause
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
                : APICallError.isInstance(cause) && cause.statusCode === 429
                  ? new RunStopped('UPSTREAM_LIMITED', 'limited')
                  : new RunStopped('UPSTREAM_ERROR', 'failed');
        controller.abort(stopped);
        // 存储中断时不把含 SQL / 参数的原始异常交给流框架记录。
        const terminal = await repository
          .stop(ownerId, id, stopped.reason, stopped.status)
          .catch(() => ({
            status: 'failed' as const,
            reason: 'INTERRUPTED' as const,
          }));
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
