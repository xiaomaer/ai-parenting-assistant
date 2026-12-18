import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { readUIMessageStream } from 'ai';
import { encodeStreamEvent, type StreamEvent } from '@parenting/contracts';
import {
  type ChatMessage,
  createChatTransport,
  messageReasoning,
  messageText,
  turnMessages,
} from '../src/lib/chat-transport.js';

test('SDK transport 将业务增量转成 text-delta，拒绝重复序号并保留业务终态', async (t) => {
  const operationId = randomUUID();
  const runId = randomUUID();
  const common = {
    protocolVersion: 1 as const,
    runId,
    conversationVersion: 1,
    contextVersion: '1:0',
  };
  const delta: StreamEvent = {
    ...common,
    seq: 3,
    type: 'answer.delta',
    answerVersion: 1,
    delta: '字🌱',
  };
  const events: StreamEvent[] = [
    { ...common, seq: 1, type: 'run.started', operationId, mode: 'fixture' },
    {
      ...common,
      seq: 2,
      type: 'reasoning.delta',
      answerVersion: 1,
      delta: '临时思考摘要',
    },
    delta,
    delta,
    {
      ...common,
      seq: 4,
      type: 'answer.retract',
      answerVersion: 1,
      blockIds: [],
      reason: 'CHECK_FAILED',
    },
    {
      ...common,
      seq: 5,
      type: 'run.ended',
      status: 'rejected',
      reason: 'CHECK_FAILED',
      recovery: 'new_operation',
    },
  ];
  t.mock.method(
    globalThis,
    'fetch',
    async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body));
      assert.equal(payload.message, '通用问题');
      assert.equal(payload.expectedVersion, 1);
      assert.equal(payload.messages, undefined);
      assert.equal(new Headers(init.headers).get('X-CSRF-Protection'), '1');
      return new Response(events.map(encodeStreamEvent).join(''), {
        headers: { 'content-type': 'text/event-stream' },
      });
    },
  );
  const states: string[] = [];
  const stream = await createChatTransport(randomUUID(), 1, (state) =>
    states.push(state.status),
  ).sendMessages({
    trigger: 'submit-message',
    chatId: randomUUID(),
    messageId: undefined,
    messages: [
      {
        id: randomUUID(),
        role: 'user',
        parts: [{ type: 'text', text: '通用问题' }],
      },
    ],
    abortSignal: undefined,
    body: { operationId },
  });
  const [capture, consume] = stream.tee();
  const consumed = (async () => {
    for await (const _message of readUIMessageStream({
      stream: consume,
      terminateOnError: true,
    })) {
      /* 使用 SDK 实际解析摘要与撤回顺序。 */
    }
  })();
  const chunks = [];
  const reader = capture.getReader();
  for (;;) {
    const item = await reader.read();
    if (item.done) break;
    chunks.push(item.value);
  }
  await consumed;
  assert.equal(chunks.filter((chunk) => chunk.type === 'text-delta').length, 1);
  assert.ok(chunks.some((chunk) => chunk.type === 'reset-step'));
  assert.equal(chunks.at(-1)?.type, 'finish');
  assert.equal(states.at(-1), 'rejected');
});

test('仅有思考摘要时失败或停止，SDK 在 reset-step 前结束摘要且不泄漏内部错误', async (t) => {
  const operationId = randomUUID();
  const runId = randomUUID();
  const common = {
    protocolVersion: 1 as const,
    runId,
    conversationVersion: 1,
    contextVersion: '1:0',
  };
  for (const reason of ['UPSTREAM_ERROR', 'USER_CANCELLED'] as const) {
    const events: StreamEvent[] = [
      { ...common, seq: 1, type: 'run.started', operationId, mode: 'google' },
      {
        ...common,
        seq: 2,
        type: 'reasoning.delta',
        answerVersion: 1,
        delta: '临时摘要',
      },
      {
        ...common,
        seq: 3,
        type: 'answer.retract',
        answerVersion: 1,
        blockIds: [],
        reason,
      },
      {
        ...common,
        seq: 4,
        type: 'run.ended',
        status: reason === 'USER_CANCELLED' ? 'cancelled' : 'failed',
        reason,
        recovery: 'new_operation',
      },
    ];
    t.mock.method(
      globalThis,
      'fetch',
      async () =>
        new Response(events.map(encodeStreamEvent).join(''), {
          headers: { 'content-type': 'text/event-stream' },
        }),
    );
    const stream = await createChatTransport(
      randomUUID(),
      1,
      () => {},
    ).sendMessages({
      trigger: 'submit-message',
      chatId: randomUUID(),
      messageId: undefined,
      messages: [
        {
          id: randomUUID(),
          role: 'user',
          parts: [{ type: 'text', text: '通用问题' }],
        },
      ],
      abortSignal: undefined,
      body: { operationId },
    });
    const [capture, consume] = stream.tee();
    const consumed = (async () => {
      for await (const _message of readUIMessageStream({
        stream: consume,
        terminateOnError: true,
      })) {
      }
    })();
    const chunks = [];
    const reader = capture.getReader();
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      chunks.push(item.value);
    }
    await consumed;
    assert.equal(
      chunks.filter((chunk) => chunk.type === 'reasoning-end').length,
      1,
    );
    assert.ok(
      chunks.findIndex((chunk) => chunk.type === 'reasoning-end') <
        chunks.findIndex((chunk) => chunk.type === 'reset-step'),
    );
  }
});

test('SDK transport 和历史恢复分开摘要与正文，回答复制与下一轮输入不含摘要', async (t) => {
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
    text: '回答正文。',
    citationIds: [],
    appliesTo: 'general' as const,
  };
  const result = {
    messageId: randomUUID(),
    text: block.text,
    reasoning: '考虑轮流和安全。',
    blocks: [block],
    answerType: 'prototype' as const,
    prototype: true as const,
    saveAllowed: false as const,
  };
  const events: StreamEvent[] = [
    { ...common, seq: 1, type: 'run.started', operationId, mode: 'google' },
    {
      ...common,
      seq: 2,
      type: 'reasoning.delta',
      answerVersion: 1,
      delta: result.reasoning,
    },
    {
      ...common,
      seq: 3,
      type: 'answer.delta',
      answerVersion: 1,
      delta: result.text,
    },
    {
      ...common,
      seq: 4,
      type: 'reasoning.delta',
      answerVersion: 1,
      delta: '补充摘要。',
    },
    {
      ...common,
      seq: 5,
      type: 'answer.final',
      answerVersion: 1,
      result: { ...result, reasoning: result.reasoning + '补充摘要。' },
    },
    {
      ...common,
      seq: 6,
      type: 'run.ended',
      status: 'completed',
      reason: 'OK',
      recovery: 'none',
    },
  ];
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(events.map(encodeStreamEvent).join(''), {
        headers: { 'content-type': 'text/event-stream' },
      }),
  );
  const stream = await createChatTransport(
    randomUUID(),
    1,
    () => {},
  ).sendMessages({
    trigger: 'submit-message',
    chatId: randomUUID(),
    messageId: undefined,
    messages: [
      {
        id: randomUUID(),
        role: 'user',
        parts: [{ type: 'text', text: '通用问题' }],
      },
    ],
    abortSignal: undefined,
    body: { operationId },
  });
  const chunks = [];
  const reader = stream.getReader();
  for (;;) {
    const item = await reader.read();
    if (item.done) break;
    chunks.push(item.value);
  }
  assert.deepEqual(
    chunks
      .filter((chunk) => chunk.type.startsWith('reasoning-'))
      .map((chunk) => chunk.type),
    ['reasoning-start', 'reasoning-delta', 'reasoning-delta', 'reasoning-end'],
  );
  assert.ok(
    chunks.findIndex((chunk) => chunk.type === 'reasoning-end') >
      chunks.findIndex((chunk) => chunk.type === 'text-delta'),
    '同一响应中的摘要与正文允许交错，界面以正文到达作为自动收起时点',
  );
  const restored = turnMessages({
    id: runId,
    operationId,
    conversationId: randomUUID(),
    conversationVersion: 1,
    contextVersion: '1:0',
    mode: 'google',
    status: 'completed',
    reason: 'OK',
    deadline: new Date().toISOString(),
    result,
    inputText: '通用问题',
    createdAt: new Date().toISOString(),
  });
  assert.equal(messageReasoning(restored[1]!), result.reasoning);
  assert.equal(messageText(restored[1]!), result.text);
  assert.equal(messageReasoning(restored[0]!), '');
});

test('摘要流断线后清空临时摘要，不留下可恢复的成功状态', async (t) => {
  const operationId = randomUUID();
  const runId = randomUUID();
  const common = {
    protocolVersion: 1 as const,
    runId,
    conversationVersion: 1,
    contextVersion: '1:0',
  };
  const events: StreamEvent[] = [
    { ...common, seq: 1, type: 'run.started', operationId, mode: 'google' },
    {
      ...common,
      seq: 2,
      type: 'reasoning.delta',
      answerVersion: 1,
      delta: '尚未确认的摘要',
    },
  ];
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(events.map(encodeStreamEvent).join(''), {
        headers: { 'content-type': 'text/event-stream' },
      }),
  );
  let last: { status: string; reasoning: string } | undefined;
  const stream = await createChatTransport(randomUUID(), 1, (state) => {
    last = state;
  }).sendMessages({
    trigger: 'submit-message',
    chatId: randomUUID(),
    messageId: undefined,
    messages: [
      {
        id: randomUUID(),
        role: 'user',
        parts: [{ type: 'text', text: '通用问题' }],
      },
    ],
    abortSignal: undefined,
    body: { operationId },
  });
  await assert.rejects(async () => {
    const reader = stream.getReader();
    for (;;) {
      if ((await reader.read()).done) break;
    }
  }, /连接中断/);
  assert.equal(last?.status, 'failed');
  assert.equal(last?.reasoning, '');
});

test('纠错先撤回旧稿和摘要，再在同一条消息中发布新稿', async (t) => {
  const operationId = randomUUID();
  const runId = randomUUID();
  const common = {
    protocolVersion: 3 as const,
    runId,
    conversationVersion: 1,
    contextVersion: '1:0',
  };
  const answer = { ...common, answerVersion: 1 as const };
  const events: StreamEvent[] = [
    { ...common, seq: 1, type: 'run.started', operationId, mode: 'remote' },
    { ...answer, seq: 2, type: 'reasoning.delta', delta: '旧摘要' },
    { ...answer, seq: 3, type: 'answer.delta', delta: '旧稿' },
    {
      ...answer,
      seq: 4,
      type: 'answer.retract',
      reason: 'CHECK_FAILED',
      blockIds: [],
    },
    { ...common, seq: 5, type: 'run.progress', phase: 'correcting' },
    { ...answer, seq: 6, type: 'reasoning.delta', delta: '新摘要' },
    { ...answer, seq: 7, type: 'answer.delta', delta: '新稿' },
    {
      ...answer,
      seq: 8,
      type: 'answer.final',
      result: {
        answerType: 'knowledge-chat',
        messageId: randomUUID(),
        policyVersion: 'knowledge-enhanced-v1',
        prototype: true,
        saveAllowed: false,
        text: '新稿',
        reasoning: '新摘要',
        knowledgeProvided: true,
        retrievalStatus: 'matched',
        citations: [],
      },
    },
    {
      ...common,
      seq: 9,
      type: 'run.ended',
      status: 'completed',
      reason: 'OK',
      recovery: 'none',
    },
  ];
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(events.map(encodeStreamEvent).join(''), {
        headers: { 'content-type': 'text/event-stream' },
      }),
  );
  const stream = await createChatTransport(
    randomUUID(),
    1,
    () => {},
  ).sendMessages({
    trigger: 'submit-message',
    chatId: randomUUID(),
    messageId: undefined,
    messages: [
      {
        id: randomUUID(),
        role: 'user',
        parts: [{ type: 'text', text: '通用问题' }],
      },
    ],
    abortSignal: undefined,
    body: { operationId },
  });
  let last;
  for await (const message of readUIMessageStream<ChatMessage>({
    stream,
    terminateOnError: true,
  }))
    last = message;
  assert.ok(last);
  assert.equal(last.id, runId);
  assert.equal(messageText(last), '新稿');
  assert.equal(messageReasoning(last), '新摘要');
});
