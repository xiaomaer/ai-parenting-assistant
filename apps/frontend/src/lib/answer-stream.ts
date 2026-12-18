import {
  answerText,
  type RunActivity,
  type AnswerCitation,
  validCitationPositions,
  isStreamEvent,
  type AnswerBlock,
  type RunResult,
  type RunCreate,
  type RunProgressPhase,
  type RunView,
  type StreamEvent,
  readSafetyNotice,
  safetyNoticeHeader,
  type SafetyNoticeCode,
} from '@parenting/contracts';
import { ContextRequestError } from './context-api.js';

export type AnswerState = {
  runId: string;
  operationId: string;
  version: number;
  contextVersion: string;
  mode: 'fixture' | 'google' | 'remote';
  seq: number;
  protocolVersion?: 1 | 2 | 3;
  activity?: RunActivity[];
  citations?: AnswerCitation[];
  text: string;
  reasoning: string;
  blocks: AnswerBlock[];
  final: RunResult | null;
  phase?: RunProgressPhase;
  extractive?: boolean;
  status: RunView['status'];
  reason: RunView['reason'];
};

export function restoredAnswer(run: RunView): AnswerState {
  return {
    runId: run.id,
    operationId: run.operationId,
    version: run.conversationVersion,
    contextVersion: run.contextVersion,
    mode: run.mode,
    seq: 0,
    activity: run.activity ?? [],
    citations:
      run.result?.answerType === 'knowledge-chat' ? run.result.citations : [],
    text: answerText(run.result),
    reasoning:
      run.result?.answerType === 'prototype' ||
      run.result?.answerType === 'chat' ||
      run.result?.answerType === 'knowledge-chat'
        ? (run.result.reasoning ?? '')
        : '',
    blocks:
      run.result?.answerType === 'prototype' ||
      run.result?.answerType === 'chat'
        ? run.result.blocks
        : [],
    final: run.result,
    status: run.status,
    reason: run.reason,
  };
}

export function applyAnswerEvent(
  state: AnswerState | null,
  event: StreamEvent,
  operationId: string,
  version: number,
): AnswerState | null {
  if (event.conversationVersion !== version) return state;
  if (event.type === 'run.started') {
    if (state || event.operationId !== operationId || event.seq !== 1)
      return state;
    return {
      runId: event.runId,
      operationId,
      version,
      contextVersion: event.contextVersion,
      mode: event.mode,
      seq: 1,
      protocolVersion: event.protocolVersion,
      activity: [],
      citations: [],
      text: '',
      reasoning: '',
      blocks: [],
      final: null,
      status: 'running',
      reason: null,
    };
  }
  if (
    !state ||
    !['running', 'streaming', 'validating'].includes(state.status) ||
    state.runId !== event.runId ||
    state.contextVersion !== event.contextVersion ||
    (state.protocolVersion !== undefined &&
      event.protocolVersion !== state.protocolVersion) ||
    event.seq <= state.seq
  )
    return state;
  if (event.seq !== state.seq + 1)
    throw new Error('回答事件缺失，请查询运行状态');
  const next = { ...state, seq: event.seq };
  switch (event.type) {
    case 'run.activity': {
      const items = state.activity ?? [];
      const previous = items.find(
        (item) => item.stepId === event.activity.stepId,
      );
      if (
        previous &&
        JSON.stringify(previous) === JSON.stringify(event.activity)
      )
        return next;
      if (
        previous
          ? previous.status !== 'running' ||
            event.activity.status === 'running' ||
            previous.order !== event.activity.order ||
            previous.kind !== event.activity.kind ||
            previous.startedAt !== event.activity.startedAt
          : event.activity.order !== items.length + 1 ||
            event.activity.status !== 'running'
      )
        throw new Error('执行过程状态不一致，请查询运行状态');
      return {
        ...next,
        activity: previous
          ? items.map((item) =>
              item.stepId === event.activity.stepId ? event.activity : item,
            )
          : [...items, event.activity],
      };
    }
    case 'answer.citation': {
      const citations = [...(state.citations ?? []), event.citation];
      if (state.final || !validCitationPositions(state.text, citations))
        throw new Error('引用定位无效');
      return { ...next, citations };
    }
    case 'run.progress':
      return {
        ...next,
        phase: event.phase,
        extractive:
          state.extractive ||
          (event.protocolVersion === 1 && event.phase === 'retrieving'),
        status:
          event.phase === 'correcting'
            ? 'running'
            : event.phase === 'validating'
              ? 'validating'
              : state.status,
      };
    case 'reasoning.delta':
      if (
        state.extractive ||
        state.final ||
        state.reasoning.length + event.delta.length > 10000
      )
        throw new Error('思考摘要超出边界');
      return { ...next, reasoning: state.reasoning + event.delta };
    case 'answer.delta':
      if (
        state.extractive ||
        state.final ||
        state.text.length + event.delta.length > 10000
      )
        throw new Error('回答文字超出边界');
      return { ...next, text: state.text + event.delta, status: 'streaming' };
    case 'answer.block': {
      if (state.blocks.some((block) => block.blockId === event.block.blockId))
        return next;
      if (
        state.extractive ||
        event.block.order !== state.blocks.length + 1 ||
        state.blocks.length >= 8 ||
        state.final
      )
        throw new Error('回答顺序不正确');
      return {
        ...next,
        blocks: [...state.blocks, event.block],
        status: 'streaming',
      };
    }
    case 'answer.retract':
      return {
        ...next,
        text: '',
        reasoning: '',
        citations: [],
        blocks: state.blocks.filter(
          (block) => !event.blockIds.includes(block.blockId),
        ),
        final: null,
      };
    case 'answer.final':
      if (
        event.result.answerType === 'knowledge-chat' &&
        (event.result.text !== state.text ||
          event.result.citations.length !== (state.citations ?? []).length ||
          event.result.citations.some((item, index) => {
            const prior = state.citations?.[index];
            return (
              !prior ||
              item.start !== prior.start ||
              item.end !== prior.end ||
              item.number !== prior.number ||
              item.referenceId !== prior.referenceId
            );
          }))
      )
        throw new Error('最终回答与流式内容不一致');
      if (state.extractive && event.result.answerType !== 'knowledge-excerpts')
        throw new Error('摘录路径不能变成生成结果');
      if (
        event.result.answerType === 'knowledge-excerpts' &&
        (state.text || state.reasoning || state.blocks.length)
      )
        throw new Error('摘录结果不能混入生成内容');
      return {
        ...next,
        text: answerText(event.result),
        citations:
          event.result.answerType === 'knowledge-chat'
            ? event.result.citations
            : [],
        reasoning:
          event.result.answerType === 'prototype' ||
          event.result.answerType === 'chat' ||
          event.result.answerType === 'knowledge-chat'
            ? (event.result.reasoning ?? '')
            : '',
        blocks:
          event.result.answerType === 'prototype' ||
          event.result.answerType === 'chat'
            ? event.result.blocks
            : [],
        final: event.result,
        status: 'validating',
      };
    case 'run.ended':
      if (event.status === 'completed' && !state.final)
        throw new Error('回答缺少最终确认，请查询运行状态');
      return {
        ...next,
        status: event.status,
        reason: event.reason,
        ...(event.status === 'completed'
          ? {}
          : {
              text: '',
              reasoning: '',
              citations: [],
              blocks: [],
              final: null,
            }),
      };
  }
}

export async function consumeAnswerStream(
  body: ReadableStream<Uint8Array>,
  receive: (event: StreamEvent) => void,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let ended: StreamEvent | null = null;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer = (buffer + decoder.decode(value, { stream: !done })).replace(
        /\r\n/g,
        '\n',
      );
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (frame.length > 65536) throw new Error('回答事件过大');
        const lines = frame.split('\n');
        const data = lines
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, ''))
          .join('\n');
        if (!data) continue;
        const event: unknown = JSON.parse(data);
        const name = lines
          .find((line) => line.startsWith('event:'))
          ?.slice(6)
          .trim();
        const id = lines
          .find((line) => line.startsWith('id:'))
          ?.slice(3)
          .trim();
        if (
          !isStreamEvent(event) ||
          name !== event.type ||
          (id && id !== `${event.runId}:${event.seq}`)
        )
          throw new Error('回答协议不兼容');
        if (ended) {
          if (event.runId === ended.runId && event.seq <= ended.seq) continue;
          throw new Error('运行结束后收到额外事件');
        }
        receive(event);
        if (event.type === 'run.ended') ended = event;
      }
      if (buffer.length > 65536) throw new Error('回答事件过大');
      if (done) break;
    }
    if (buffer.trim() || !ended)
      throw new Error('连接中断，回答尚未完成，请查询运行状态');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function startAnswer(
  id: string,
  input: RunCreate,
  signal: AbortSignal,
  receive: (event: StreamEvent) => void,
  onNotice?: (code: SafetyNoticeCode) => void,
): Promise<RunView | null> {
  const response = await fetch(`/api/conversations/${id}/runs`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Protection': '1',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(input),
  });
  signal.throwIfAborted();
  const notice = readSafetyNotice(response.headers.get(safetyNoticeHeader));
  if (notice) onNotice?.(notice.code);
  if (response.status === 401)
    window.dispatchEvent(new Event('parenting:unauthorized'));
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new ContextRequestError(
      response.status,
      error.message ?? '生成未成功，请稍后重试',
      notice?.code,
    );
  }
  if (response.headers.get('content-type')?.includes('application/json'))
    return response.json() as Promise<RunView>;
  if (
    !response.headers.get('content-type')?.includes('text/event-stream') ||
    !response.body
  )
    throw new Error('回答协议不兼容');
  await consumeAnswerStream(response.body, receive);
  return null;
}
