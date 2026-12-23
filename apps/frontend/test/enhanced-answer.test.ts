import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import {
  citationMarkdown,
  sourceLink,
  copyKnowledgeAnswer,
  knowledgeAnswerLabel,
} from '../src/lib/answer-citations.js';
import {
  applyAnswerEvent,
  consumeAnswerStream,
} from '../src/lib/answer-stream.js';
import { encodeStreamEvent } from '@parenting/contracts';
import type { KnowledgeChatAnswer, StreamEvent } from '@parenting/contracts';

test('正文只有实际定位的编号能成为受控引用，外链来源限制 HTTPS', () => {
  const text = '普通[1]，资料[1]';
  const citation = {
    start: 8,
    end: 11,
    number: 1,
    referenceId: 'a'.repeat(64),
  };
  assert.equal(text.slice(8), '[1]');
  const result = citationMarkdown(text, [citation], 'synthetic');
  assert.equal(result.text, '普通[1]，资料[1](#synthetic-8)');
  assert.equal(result.targets.size, 1);
  for (const url of [
    'javascript:alert(1)',
    'http://example.com',
    'https://secret@example.com',
    'invalid',
  ])
    assert.equal(sourceLink(url), null);
});

test('v2 先检索再生成不会成为摘录，过程去重并拒绝终态复活', () => {
  const operationId = randomUUID();
  const envelope = {
    protocolVersion: 2 as const,
    runId: randomUUID(),
    conversationVersion: 1,
    contextVersion: '1:0',
  };

  const apply = (
    state: Parameters<typeof applyAnswerEvent>[0],
    event: StreamEvent,
  ) => applyAnswerEvent(state, event, operationId, 1);

  let state = apply(null, {
    ...envelope,
    seq: 1,
    type: 'run.started',
    mode: 'google',
    operationId,
  });
  state = apply(state, {
    ...envelope,
    seq: 2,
    type: 'run.progress',
    phase: 'retrieving',
  });
  state = apply(state, {
    ...envelope,
    seq: 3,
    type: 'answer.delta',
    answerVersion: 1,
    delta: '正文',
  });
  assert.equal(state?.text, '正文');
  assert.equal(state?.extractive, false);
  state = apply(state, {
    ...envelope,
    seq: 4,
    type: 'run.ended',
    status: 'cancelled',
    reason: 'USER_CANCELLED',
    recovery: 'new_operation',
  });
  assert.equal(state?.text, '');
  assert.equal(
    apply(state, {
      ...envelope,
      seq: 5,
      type: 'answer.delta',
      answerVersion: 1,
      delta: '迟到',
    }),
    state,
  );
});

test('新复制保留来源对应且不带内部标记或过程', () => {
  const value: KnowledgeChatAnswer = {
    answerType: 'knowledge-chat',
    policyVersion: 'knowledge-enhanced-v1',
    messageId: randomUUID(),
    text: '回答[1]',
    retrievalStatus: 'matched',
    knowledgeProvided: true,
    citations: [{ start: 2, end: 5, number: 1, referenceId: 'a'.repeat(64) }],
    prototype: true,
    saveAllowed: false,
  };
  const text = copyKnowledgeAnswer(value, [
    {
      id: 'a'.repeat(64),
      sourceId: 'synthetic',
      title: '虚构资料',
      organization: '项目',
      excerpt: '原文',
      age: { minMonths: 0, maxMonths: 72 },
      limitations: '限制',
      testMaterial: true,
    },
  ]);
  assert.match(text, /\[1\] 虚构资料/);
  assert.match(text, /非权威来源/);
  assert.ok(!text.includes('cite:K'));
});

test('JSONB 调整字段顺序不改变引用语义，final 不误撤回', () => {
  const operationId = randomUUID();
  const envelope = {
    protocolVersion: 2 as const,
    runId: randomUUID(),
    conversationVersion: 1,
    contextVersion: '1:0',
  };
  const citation = { start: 2, end: 5, number: 1, referenceId: 'a'.repeat(64) };
  let state = applyAnswerEvent(
    null,
    { ...envelope, seq: 1, type: 'run.started', operationId, mode: 'google' },
    operationId,
    1,
  );
  state = applyAnswerEvent(
    state,
    {
      ...envelope,
      seq: 2,
      type: 'answer.delta',
      answerVersion: 1,
      delta: '回答[1]',
    },
    operationId,
    1,
  );
  state = applyAnswerEvent(
    state,
    {
      ...envelope,
      seq: 3,
      type: 'answer.citation',
      answerVersion: 1,
      citation,
    },
    operationId,
    1,
  );
  const reordered = {
    referenceId: citation.referenceId,
    number: 1,
    end: 5,
    start: 2,
  };
  const result: KnowledgeChatAnswer = {
    answerType: 'knowledge-chat',
    policyVersion: 'knowledge-enhanced-v1',
    messageId: randomUUID(),
    text: '回答[1]',
    retrievalStatus: 'matched',
    knowledgeProvided: true,
    citations: [reordered],
    prototype: true,
    saveAllowed: false,
  };
  const final = applyAnswerEvent(
    state,
    { ...envelope, seq: 4, type: 'answer.final', answerVersion: 1, result },
    operationId,
    1,
  );
  assert.equal(final?.text, result.text);
});

test('v2 活动和引用经逐字节拆包仍保序，重复/跨run隔离且拒绝复活', async () => {
  const operationId = randomUUID();
  const envelope = {
    protocolVersion: 2 as const,
    runId: randomUUID(),
    conversationVersion: 1,
    contextVersion: '1:0',
  };
  const activity = {
    stepId: randomUUID(),
    order: 1,
    kind: 'retrieving' as const,
    title: '查找知识资料',
    status: 'running' as const,
    startedAt: '2026-12-10T00:00:00Z',
    endedAt: null,
    durationMs: null,
    summary: '',
  };
  const started: StreamEvent = {
    ...envelope,
    seq: 1,
    type: 'run.started',
    operationId,
    mode: 'google',
  };
  const running: StreamEvent = {
    ...envelope,
    seq: 2,
    type: 'run.activity',
    activity,
  };
  const finished: StreamEvent = {
    ...envelope,
    seq: 3,
    type: 'run.activity',
    activity: {
      ...activity,
      status: 'succeeded',
      endedAt: '2026-12-10T00:00:01Z',
      durationMs: 1000,
    },
  };
  const result: KnowledgeChatAnswer = {
    answerType: 'knowledge-chat',
    policyVersion: 'knowledge-enhanced-v1',
    messageId: randomUUID(),
    text: '🙂回答[1]',
    citations: [{ start: 4, end: 7, number: 1, referenceId: 'a'.repeat(64) }],
    retrievalStatus: 'matched',
    knowledgeProvided: true,
    prototype: true,
    saveAllowed: false,
  };
  const events: StreamEvent[] = [
    started,
    running,
    running,
    finished,
    {
      ...envelope,
      seq: 4,
      type: 'answer.delta',
      answerVersion: 1,
      delta: result.text,
    },
    {
      ...envelope,
      seq: 5,
      type: 'answer.citation',
      answerVersion: 1,
      citation: result.citations[0]!,
    },
    { ...envelope, seq: 6, type: 'answer.final', answerVersion: 1, result },
    {
      ...envelope,
      seq: 7,
      type: 'run.ended',
      status: 'completed',
      reason: 'OK',
      recovery: 'none',
    },
  ];
  const bytes = new TextEncoder().encode(
    events.map(encodeStreamEvent).join(''),
  );
  let state: ReturnType<typeof applyAnswerEvent> = null;
  await consumeAnswerStream(
    new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    }),
    (event) => {
      state = applyAnswerEvent(state, event, operationId, 1);
    },
  );
  assert.equal(state!.text, result.text);
  assert.equal(state!.activity!.length, 1);
  assert.equal(state!.activity![0]!.status, 'succeeded');
  const initial = applyAnswerEvent(null, started, operationId, 1);
  assert.equal(
    applyAnswerEvent(
      initial,
      { ...running, runId: randomUUID() },
      operationId,
      1,
    ),
    initial,
  );
  assert.throws(() =>
    applyAnswerEvent(initial, { ...running, seq: 3 }, operationId, 1),
  );
  const completedStep = [running, finished].reduce(
    (value, event) => applyAnswerEvent(value, event, operationId, 1),
    initial,
  );
  assert.throws(() =>
    applyAnswerEvent(completedStep, { ...running, seq: 4 }, operationId, 1),
  );
});

test('检索提示区分无命中、故障、跳过和已提供但无直接引用', () => {
  const base: KnowledgeChatAnswer = {
    answerType: 'knowledge-chat',
    policyVersion: 'knowledge-enhanced-v1',
    messageId: randomUUID(),
    text: '通用建议：请补充。',
    citations: [],
    retrievalStatus: 'matched',
    knowledgeProvided: true,
    prototype: true,
    saveAllowed: false,
  };
  assert.match(knowledgeAnswerLabel(base), /未形成直接引用/);
  for (const [retrievalStatus, expected] of [
    ['empty', /^本次未找到可引用的知识库资料$/],
    ['unavailable', /^知识库资料暂不可用$/],
    ['skipped', /优先安全支持/],
    ['age_unknown', /未提供年龄/],
    ['age_conflict', /待确认孩子年龄/],
  ] as const)
    assert.match(
      knowledgeAnswerLabel({
        ...base,
        retrievalStatus,
        knowledgeProvided: false,
      }),
      expected,
    );
  assert.ok(!copyKnowledgeAnswer(base, []).includes('[1]'));
});
