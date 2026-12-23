import type { ChatTransport, UIMessage, UIMessageChunk } from 'ai';
import {
  answerText,
  type ChatTurn,
  type MemoryContext,
  type DiscoveryRef,
  type RunCreate,
  type RunView,
  type SafetyNoticeCode,
} from '@parenting/contracts';
import {
  applyAnswerEvent,
  restoredAnswer,
  startAnswer,
  type AnswerState,
} from './answer-stream.js';

import { knowledgeNotice } from './knowledge-notice.js';

export type ChatMessage = UIMessage<{ run?: RunView }>;

export const messageText = (message: ChatMessage) =>
  message.parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('');

export const messageReasoning = (message: ChatMessage) =>
  message.parts
    .filter((part) => part.type === 'reasoning')
    .map((part) => part.text)
    .join('');

export function turnMessages(turn: ChatTurn): ChatMessage[] {
  const result = knowledgeNotice(turn.knowledge)?.blocked ? null : turn.result;
  return [
    {
      id: `${turn.operationId}:user`,
      role: 'user',
      parts: [{ type: 'text', text: turn.inputText }],
      metadata: { run: turn },
    },
    {
      id: turn.id,
      role: 'assistant',
      parts: [
        ...((result?.answerType === 'prototype' ||
          result?.answerType === 'chat' ||
          result?.answerType === 'knowledge-chat') &&
        result.reasoning
          ? [{ type: 'reasoning' as const, text: result.reasoning }]
          : []),
        { type: 'text', text: answerText(result) },
      ],
      metadata: { run: turn },
    },
  ];
}

// SDK 只管理 UI 消息；鉴权、幂等、额度、上下文和终态仍由业务接口决定。
export function createChatTransport(
  conversationId: string,
  version: number,
  observe: (state: AnswerState) => void,
  onNotice?: (code: SafetyNoticeCode) => void,
): ChatTransport<ChatMessage> {
  return {
    reconnectToStream: async () => null,
    async sendMessages({ messages, abortSignal, body }) {
      const user = [...messages]
        .reverse()
        .find((message) => message.role === 'user');
      const request = body as Record<string, unknown> | undefined;
      if (!user || typeof request?.operationId !== 'string')
        throw new Error('发送内容不完整');
      const input: RunCreate = {
        operationId: request.operationId,
        expectedVersion: version,
        message: messageText(user),
        ...(request.actionContext
          ? {
              actionContext:
                request.actionContext as import('@parenting/contracts').ActionContext,
            }
          : {}),
        ...(request.discoveryRef
          ? {
              discoveryRef: request.discoveryRef as DiscoveryRef,
            }
          : {}),
        ...(request.memoryContext
          ? { memoryContext: request.memoryContext as MemoryContext }
          : {}),
        ...(typeof request.replacesRunId === 'string' &&
        typeof request.expectedHeadId === 'string'
          ? {
              replacesRunId: request.replacesRunId,
              expectedHeadId: request.expectedHeadId,
            }
          : {}),
      };
      const controller = new AbortController();
      const signal = abortSignal
        ? AbortSignal.any([
            controller.signal,
            abortSignal,
            AbortSignal.timeout(95000),
          ])
        : controller.signal;
      let state: AnswerState | null = null;
      return new ReadableStream<UIMessageChunk>({
        start(stream) {
          const emit = (chunk: UIMessageChunk) => {
            signal.throwIfAborted();
            stream.enqueue(chunk);
          };

          let reasoningStarted = false;
          let reasoningEnded = false;

          const reasoningDelta = (delta: string) => {
            if (!reasoningStarted) {
              emit({ type: 'reasoning-start', id: 'reasoning' });
              reasoningStarted = true;
            }
            emit({ type: 'reasoning-delta', id: 'reasoning', delta });
          };

          const endReasoning = () => {
            if (reasoningStarted && !reasoningEnded) {
              emit({ type: 'reasoning-end', id: 'reasoning' });
              reasoningEnded = true;
            }
          };

          const begin = (run: RunView | AnswerState) => {
            const id = 'runId' in run ? run.runId : run.id;
            emit({ type: 'start', messageId: id });
            emit({ type: 'text-start', id: 'answer' });
          };

          void (async () => {
            const existing = await startAnswer(
              conversationId,
              input,
              signal,
              (event) => {
                const next = applyAnswerEvent(
                  state,
                  event,
                  input.operationId,
                  version,
                );
                if (!next || next === state) return;
                state = next;
                observe(next);
                if (event.type === 'run.started') begin(next);
                if (
                  event.type === 'run.progress' &&
                  event.phase === 'correcting'
                ) {
                  reasoningStarted = false;
                  reasoningEnded = false;
                  emit({ type: 'text-start', id: 'answer' });
                }
                if (event.type === 'reasoning.delta')
                  reasoningDelta(event.delta);
                if (
                  event.type === 'answer.retract' ||
                  event.type === 'run.ended'
                )
                  endReasoning();
                if (event.type === 'answer.delta')
                  emit({
                    type: 'text-delta',
                    id: 'answer',
                    delta: event.delta,
                  });
                if (event.type === 'answer.block')
                  emit({
                    type: 'text-delta',
                    id: 'answer',
                    delta:
                      (next.blocks.length > 1 ? '\n\n' : '') + event.block.text,
                  });
                if (
                  event.type === 'answer.retract' ||
                  (event.type === 'run.ended' && event.status !== 'completed')
                )
                  emit({ type: 'reset-step' });
                if (event.type === 'run.ended') {
                  if (event.status === 'completed')
                    emit({ type: 'text-end', id: 'answer' });
                  emit({
                    type: 'finish',
                    finishReason:
                      event.status === 'completed' ? 'stop' : 'error',
                  });
                }
              },
              onNotice,
            );
            if (existing) {
              state = restoredAnswer(existing);
              observe(state);
              begin(existing);
              if (
                (existing.result?.answerType === 'prototype' ||
                  existing.result?.answerType === 'chat' ||
                  existing.result?.answerType === 'knowledge-chat') &&
                existing.result.reasoning
              ) {
                reasoningDelta(existing.result.reasoning);
                endReasoning();
              }
              if (
                existing.result?.answerType === 'prototype' ||
                existing.result?.answerType === 'chat' ||
                existing.result?.answerType === 'knowledge-chat'
              )
                emit({
                  type: 'text-delta',
                  id: 'answer',
                  delta: answerText(existing.result),
                });
              emit({ type: 'text-end', id: 'answer' });
              emit({ type: 'finish', finishReason: 'stop' });
            }
            stream.close();
          })().catch((error) => {
            if (state)
              observe({
                ...state,
                text: '',
                reasoning: '',
                blocks: [],
                final: null,
                status: 'failed',
                reason: 'DISCONNECTED',
              });
            if (!signal.aborted) stream.error(error);
            else {
              try {
                stream.close();
              } catch {
                /* SDK 已取消读取。 */
              }
            }
          });
        },
        cancel() {
          controller.abort();
        },
      });
    },
  };
}
