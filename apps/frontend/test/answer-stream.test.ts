import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  encodeStreamEvent,
  isStreamEvent,
  type StreamEvent,
} from '@parenting/contracts';
import {
  applyAnswerEvent,
  consumeAnswerStream,
  followAnswer,
  restoredAnswer,
} from '../src/lib/answer-stream.js';

const operationId = randomUUID();
const runId = randomUUID();
const common = {
  protocolVersion: 1 as const,
  runId,
  conversationVersion: 1,
  contextVersion: '1:0',
};
const block = {
  blockId: randomUUID(),
  order: 1,
  type: 'context' as const,
  text: '中文完整块 🌱',
  citationIds: [],
  appliesTo: 'general' as const,
};
const events: StreamEvent[] = [
  { ...common, seq: 1, type: 'run.started', operationId, mode: 'fixture' },
  { ...common, seq: 2, type: 'answer.block', answerVersion: 1, block },
  {
    ...common,
    seq: 3,
    type: 'answer.final',
    answerVersion: 1,
    result: {
      messageId: randomUUID(),
      blocks: [block],
      answerType: 'prototype',
      prototype: true,
      saveAllowed: false,
    },
  },
  {
    ...common,
    seq: 4,
    type: 'run.ended',
    status: 'completed',
    reason: 'OK',
    recovery: 'none',
  },
];

function body(text: string, chunkSize = 1) {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += chunkSize)
        controller.enqueue(bytes.slice(offset, offset + chunkSize));
      controller.close();
    },
  });
}

test('SSE 任意字节切分、中文 UTF-8、CRLF、多行 data 与心跳', async () => {
  const text =
    ': heartbeat\r\n\r\n' +
    events
      .map((event) => encodeStreamEvent(event).replace(/\n/g, '\r\n'))
      .join('');
  const received: StreamEvent[] = [];
  await consumeAnswerStream(body(text), (event) => received.push(event));
  assert.deepEqual(received, events);
  const repeated: StreamEvent[] = [];
  await consumeAnswerStream(
    body(
      events.map(encodeStreamEvent).join('') + encodeStreamEvent(events[3]!),
    ),
    (event) => repeated.push(event),
  );
  assert.equal(repeated.length, events.length);
  const multiline = events
    .map(
      (event) =>
        `event: ${event.type}\ndata: ${JSON.stringify(event, null, 2).replace(/\n/g, '\ndata: ')}\n\n`,
    )
    .join('');
  await consumeAnswerStream(body(multiline, 7), () => {});
});

test('摘要按字节恢复、去重和校验顺序；撤回与失败清空，迟到摘要无效', async () => {
  const summary: StreamEvent = {
    ...common,
    seq: 2,
    type: 'reasoning.delta',
    answerVersion: 1,
    delta: '先考虑年龄与安全。🌱',
  };
  const failed: StreamEvent = {
    ...common,
    seq: 4,
    type: 'run.ended',
    status: 'cancelled',
    reason: 'USER_CANCELLED',
    recovery: 'new_operation',
  };
  const retracted: StreamEvent = {
    ...common,
    seq: 3,
    type: 'answer.retract',
    answerVersion: 1,
    blockIds: [],
    reason: 'USER_CANCELLED',
  };
  const received: StreamEvent[] = [];
  await consumeAnswerStream(
    body(
      [events[0]!, summary, retracted, failed].map(encodeStreamEvent).join(''),
    ),
    (event) => received.push(event),
  );
  assert.deepEqual(received, [events[0], summary, retracted, failed]);
  let state = applyAnswerEvent(null, events[0]!, operationId, 1);
  state = applyAnswerEvent(state, summary, operationId, 1);
  assert.equal(state?.reasoning, summary.delta);
  assert.equal(state?.text, '');
  assert.equal(applyAnswerEvent(state, summary, operationId, 1), state);
  assert.throws(
    () => applyAnswerEvent(state, { ...summary, seq: 4 }, operationId, 1),
    /缺失/,
  );
  assert.throws(
    () =>
      applyAnswerEvent(
        { ...state!, reasoning: '字'.repeat(10000) },
        { ...summary, seq: 3 },
        operationId,
        1,
      ),
    /超出/,
  );
  state = applyAnswerEvent(state, retracted, operationId, 1);
  assert.equal(state?.reasoning, '');
  state = applyAnswerEvent(state, failed, operationId, 1);
  assert.equal(
    applyAnswerEvent(state, { ...summary, seq: 5 }, operationId, 1),
    state,
  );
  const saved = {
    id: runId,
    operationId,
    conversationId: randomUUID(),
    conversationVersion: 1,
    contextVersion: '1:0',
    mode: 'google' as const,
    status: 'completed' as const,
    reason: 'OK' as const,
    deadline: new Date().toISOString(),
    result: {
      messageId: randomUUID(),
      reasoning: summary.delta,
      blocks: [block],
      answerType: 'prototype' as const,
      prototype: true as const,
      saveAllowed: false as const,
    },
  };
  assert.equal(restoredAnswer(saved).reasoning, summary.delta);
  const { reasoning: _reasoning, ...legacyResult } = saved.result;
  assert.equal(
    restoredAnswer({ ...saved, result: legacyResult }).reasoning,
    '',
  );
});
test('非法协议、字段、ID、缺失终态、截断与过大事件不能当作完成', async () => {
  for (const invalid of [
    { ...events[0], protocolVersion: 4 },
    { ...events[0], secret: 'extra' },
    { ...events[1], block: { ...block, citationIds: ['invented'] } },
  ])
    assert.equal(isStreamEvent(invalid), false);
  for (const text of [
    events.slice(0, 3).map(encodeStreamEvent).join(''),
    'data: {"broken":',
    'a'.repeat(65537),
    encodeStreamEvent(events[0]!).replace(
      'event: run.started',
      'event: unknown',
    ),
    encodeStreamEvent(events[0]!).replace(`id: ${runId}:1`, 'id: wrong'),
  ])
    await assert.rejects(() => consumeAnswerStream(body(text, 1024), () => {}));
});
test('会话整理只更新实际阶段，失败与历史恢复不产生正文或思考摘要', async () => {
  const progress: StreamEvent = {
    ...common,
    seq: 2,
    type: 'run.progress',
    phase: 'summarizing',
  };
  const terminal: StreamEvent = {
    ...common,
    seq: 3,
    type: 'run.ended',
    status: 'failed',
    reason: 'CONTEXT_SUMMARY_UNAVAILABLE',
    recovery: 'new_operation',
  };
  const received: StreamEvent[] = [];
  await consumeAnswerStream(
    body([events[0]!, progress, terminal].map(encodeStreamEvent).join('')),
    (event) => received.push(event),
  );
  let state = applyAnswerEvent(null, events[0]!, operationId, 1);
  state = applyAnswerEvent(state, progress, operationId, 1);
  assert.equal(state?.phase, 'summarizing');
  assert.equal(state?.text, '');
  assert.equal(state?.reasoning, '');
  state = applyAnswerEvent(state, terminal, operationId, 1);
  assert.equal(state?.reason, 'CONTEXT_SUMMARY_UNAVAILABLE');
  assert.equal(state?.final, null);
  assert.equal(state?.status, 'failed');
  assert.equal(
    applyAnswerEvent(state, { ...progress, seq: 4 }, operationId, 1),
    state,
  );
  const restored = restoredAnswer({
    id: runId,
    conversationId: randomUUID(),
    operationId,
    conversationVersion: 1,
    contextVersion: '1:0',
    mode: 'google',
    deadline: new Date().toISOString(),
    result: null,
    status: 'rejected',
    reason: 'CONTEXT_NEEDS_INPUT',
  });
  assert.equal(restored.phase, undefined);
  assert.equal(restored.text, '');
  assert.equal(restored.reasoning, '');
});

test('状态按 run / 版本 / 序号隔离，重复去重，终态后忽略迟到结果', () => {
  let state = applyAnswerEvent(null, events[0]!, operationId, 1);
  assert.equal(applyAnswerEvent(null, events[0]!, randomUUID(), 1), null);
  assert.equal(applyAnswerEvent(null, events[0]!, operationId, 2), null);
  state = applyAnswerEvent(state, events[1]!, operationId, 1);
  assert.equal(applyAnswerEvent(state, events[1]!, operationId, 1), state);
  assert.equal(
    applyAnswerEvent(
      state,
      { ...events[2]!, runId: randomUUID() },
      operationId,
      1,
    ),
    state,
  );
  assert.throws(
    () => applyAnswerEvent(state, events[3]!, operationId, 1),
    /缺失/,
  );
  assert.throws(
    () => applyAnswerEvent(state, { ...events[3]!, seq: 3 }, operationId, 1),
    /最终确认/,
  );
  state = applyAnswerEvent(state, events[2]!, operationId, 1);
  assert.equal(state?.status, 'validating');
  state = applyAnswerEvent(state, events[3]!, operationId, 1);
  assert.equal(state?.status, 'completed');
  assert.equal(
    applyAnswerEvent(state, { ...events[1]!, seq: 5 }, operationId, 1),
    state,
  );
});
test('撤回和失败终态清空正文，不能恢复最终答案', () => {
  let state = applyAnswerEvent(null, events[0]!, operationId, 1);
  state = applyAnswerEvent(state, events[1]!, operationId, 1);
  state = applyAnswerEvent(
    state,
    {
      ...common,
      seq: 3,
      type: 'answer.retract',
      answerVersion: 1,
      blockIds: [block.blockId],
      reason: 'CHECK_FAILED',
    },
    operationId,
    1,
  );
  assert.equal(state?.blocks.length, 0);
  state = applyAnswerEvent(
    state,
    {
      ...common,
      seq: 4,
      type: 'run.ended',
      status: 'rejected',
      reason: 'CHECK_FAILED',
      recovery: 'new_operation',
    },
    operationId,
    1,
  );
  assert.equal(
    applyAnswerEvent(state, { ...events[2]!, seq: 5 }, operationId, 1),
    state,
  );
});

test('真实文字增量顺序累积、UTF-8 分片及撤回，最终确认不能被迟到增量改写', () => {
  let state = applyAnswerEvent(null, events[0]!, operationId, 1);
  state = applyAnswerEvent(
    state,
    {
      ...common,
      seq: 2,
      type: 'answer.delta',
      answerVersion: 1,
      delta: '先轮流',
    },
    operationId,
    1,
  );
  state = applyAnswerEvent(
    state,
    {
      ...common,
      seq: 3,
      type: 'answer.delta',
      answerVersion: 1,
      delta: '玩。🌱',
    },
    operationId,
    1,
  );
  assert.equal(state?.text, '先轮流玩。🌱');
  assert.equal(state?.status, 'streaming');
  state = applyAnswerEvent(
    state,
    {
      ...common,
      seq: 4,
      type: 'answer.retract',
      answerVersion: 1,
      blockIds: [],
      reason: 'CHECK_FAILED',
    },
    operationId,
    1,
  );
  assert.equal(state?.text, '');
  state = applyAnswerEvent(
    state,
    {
      ...common,
      seq: 5,
      type: 'run.ended',
      status: 'rejected',
      reason: 'CHECK_FAILED',
      recovery: 'new_operation',
    },
    operationId,
    1,
  );
  assert.equal(
    applyAnswerEvent(
      state,
      {
        ...common,
        seq: 6,
        type: 'answer.delta',
        answerVersion: 1,
        delta: '迟到',
      },
      operationId,
      1,
    ),
    state,
  );
});

const backgroundRun = () =>
  ({
    id: runId,
    conversationId: randomUUID(),
    operationId,
    conversationVersion: 1,
    contextVersion: '1:0',
    mode: 'fixture',
    status: 'running',
    reason: null,
    deadline: new Date(Date.now() + 5000).toISOString(),
    result: null,
  }) as const;

test('短暂断线重订阅不清空正文，重放不再从头渲染', async (t) => {
  const requests: string[] = [];
  const states: number[] = [];
  const network: boolean[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push(`${init.method ?? 'GET'} ${url}`);
    const frames: StreamEvent[] = events.slice(0, 2);
    if (requests.length > 1)
      frames.push(
        { ...common, seq: 3, type: 'run.progress', phase: 'validating' },
        { ...events[2]!, seq: 4 },
        { ...events[3]!, seq: 5 },
      );
    return new Response(frames.map(encodeStreamEvent).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  await followAnswer(
    backgroundRun(),
    AbortSignal.timeout(6000),
    (state) => states.push(state?.seq ?? -1),
    (offline) => network.push(offline),
  );
  assert.deepEqual(requests, Array(2).fill(`GET /api/runs/${runId}/events`));
  assert.deepEqual(network, [false, true, false]);
  assert.deepEqual(states, [1, 2, 3]);
});

test('断线期间撤回或失去权限时，清除旧草稿并停止使用失效订阅', async (t) => {
  for (const revoked of [true, false]) {
    const run = backgroundRun();
    const states: number[] = [];
    const abort = new AbortController();
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
      if (++calls === 1)
        return new Response(
          events.slice(0, 2).map(encodeStreamEvent).join(''),
          { headers: { 'content-type': 'text/event-stream' } },
        );
      return revoked ? new Response(null, { status: 403 }) : Response.json(run);
    });
    await followAnswer(
      run,
      AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]),
      (state) => {
        states.push(state?.seq ?? -1);
        if (!state && !revoked) queueMicrotask(() => abort.abort());
      },
      () => {},
    );
    assert.equal(calls, 2);
    assert.deepEqual(states, [1, 2, -1]);
    t.mock.restoreAll();
  }
});
