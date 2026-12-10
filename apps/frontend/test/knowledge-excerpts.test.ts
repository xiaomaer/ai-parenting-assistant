import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  encodeStreamEvent,
  isStreamEvent,
  type RunView,
  type StreamEvent,
  runReasonMessages,
} from '@parenting/contracts';
import {
  knowledgeExcerpts,
  excerptsDescription,
} from '../src/lib/knowledge-excerpts.js';
import { applyAnswerEvent, restoredAnswer } from '../src/lib/answer-stream.js';
import { turnMessages, messageText } from '../src/lib/chat-transport.js';

const run: RunView = {
  id: randomUUID(),
  conversationId: randomUUID(),
  operationId: randomUUID(),
  conversationVersion: 1,
  contextVersion: '1:0',
  mode: 'google',
  status: 'completed',
  reason: 'OK',
  deadline: new Date().toISOString(),
  knowledge: {
    state: 'verified',
    reason: null,
    checkedAt: new Date().toISOString(),
  },
  result: {
    messageId: randomUUID(),
    answerType: 'knowledge-excerpts',
    templateVersion: 'knowledge-excerpts-v1',
    referenceIds: ['a'.repeat(64), 'b'.repeat(64)],
    prototype: true,
    saveAllowed: false,
  },
  references: ['a', 'b'].map((id) => ({
    id: id.repeat(64),
    sourceId: id,
    title: `资料${id}`,
    organization: '自编测试',
    excerpt: `条件${id}。\n不要抛球。`,
    age: { minMonths: 0, maxMonths: 72 },
    limitations: '仅为虚构测试，非权威建议。',
    testMaterial: true,
  })),
};

test('缺少追问主题保留用户消息，恢复与终态均无正文、整卡或复制', () => {
  const rejected: RunView = {
    ...run,
    status: 'rejected',
    reason: 'KNOWLEDGE_NEEDS_CONTEXT',
    result: null,
    references: [],
    knowledge: {
      state: 'untracked',
      reason: null,
      checkedAt: new Date().toISOString(),
    },
  };
  assert.equal(
    runReasonMessages.KNOWLEDGE_NEEDS_CONTEXT,
    '请补充你想继续讨论的问题主题，再试一次。',
  );
  assert.equal(restoredAnswer(rejected).text, '');
  assert.equal(knowledgeExcerpts(rejected), null);
  const messages = turnMessages({
    ...rejected,
    inputText: '那怎么办',
    createdAt: new Date().toISOString(),
  });
  assert.equal(messageText(messages[0]!), '那怎么办');
  assert.equal(messageText(messages[1]!), '');
  const ended: StreamEvent = {
    type: 'run.ended',
    runId: run.id,
    protocolVersion: 1,
    contextVersion: '1:0',
    conversationVersion: 1,
    seq: 2,
    status: 'rejected',
    reason: 'KNOWLEDGE_NEEDS_CONTEXT',
    recovery: 'new_operation',
  };
  assert.ok(isStreamEvent(ended));
});

test('摘录模板按最终ID排序，正文、来源、年龄、限制和性质共同复制', () => {
  const result = knowledgeExcerpts({
    ...run,
    references: [...run.references!].reverse(),
  });
  assert.equal(result?.cards.length, 2);
  assert.equal(result?.cards[0]?.id, 'a'.repeat(64));
  for (const reference of run.references!) {
    assert.ok(result?.text.includes(reference.excerpt));
    assert.ok(result?.text.includes(reference.limitations));
    assert.ok(result?.text.includes(reference.organization));
  }
  assert.ok(result?.text.includes(excerptsDescription));
  assert.ok(result?.text.includes('项目自编测试资料，非权威来源'));
  assert.ok(result?.text.includes('0–72 个月'));
  assert.equal(result?.text.includes('建议先观察'), false);
});

test('未知模板、资料集合不一致及未完成/核验失败一律没有正文和复制', () => {
  for (const view of [
    { ...run, references: [] },
    { ...run, references: [run.references![0]!, run.references![0]!] },
    {
      ...run,
      references: [
        ...run.references!,
        { ...run.references![0]!, id: 'f'.repeat(64) },
      ],
    },
    { ...run, status: 'validating' as const },
    { ...run, knowledge: { ...run.knowledge!, state: 'invalidated' as const } },
    { ...run, knowledge: { ...run.knowledge!, state: 'unavailable' as const } },
    {
      ...run,
      result: {
        ...run.result!,
        templateVersion: 'unknown',
      } as unknown as RunView['result'],
    },
  ])
    assert.equal(knowledgeExcerpts(view), null);
  assert.equal(knowledgeExcerpts(run, true), null);
  assert.equal(knowledgeExcerpts({ ...run, result: null }), null);
  const legacy = {
    messageId: randomUUID(),
    answerType: 'prototype' as const,
    prototype: true as const,
    saveAllowed: false as const,
    blocks: [
      {
        blockId: randomUUID(),
        order: 1,
        type: 'context' as const,
        text: '旧正文',
        citationIds: [],
        appliesTo: 'general' as const,
      },
    ],
  };
  assert.equal(knowledgeExcerpts({ ...run, result: legacy }), null);
});

test('摘录SSE没有文字增量，final与completed配对，停止和迟到结果隔离', () => {
  const common = {
    protocolVersion: 1 as const,
    runId: run.id,
    conversationVersion: 1,
    contextVersion: '1:0',
  };
  const start: StreamEvent = {
    ...common,
    seq: 1,
    type: 'run.started',
    operationId: run.operationId,
    mode: 'google',
  };
  const progress: StreamEvent = {
    ...common,
    seq: 2,
    type: 'run.progress',
    phase: 'retrieving',
  };
  const final: StreamEvent = {
    ...common,
    seq: 3,
    type: 'answer.final',
    answerVersion: 1,
    result: run.result!,
  };
  const ended: StreamEvent = {
    ...common,
    seq: 4,
    type: 'run.ended',
    status: 'completed',
    reason: 'OK',
    recovery: 'none',
  };
  assert.ok(isStreamEvent(progress));
  assert.ok(encodeStreamEvent(final).includes('knowledge-excerpts'));
  let state = applyAnswerEvent(null, start, run.operationId, 1);
  state = applyAnswerEvent(state, progress, run.operationId, 1);
  assert.equal(state?.text, '');
  assert.equal(state?.extractive, true);
  assert.throws(() =>
    applyAnswerEvent(
      state,
      {
        ...common,
        seq: 3,
        type: 'answer.delta',
        answerVersion: 1,
        delta: '额外建议',
      },
      run.operationId,
      1,
    ),
  );
  state = applyAnswerEvent(state, final, run.operationId, 1);
  assert.equal(state?.status, 'validating');
  assert.equal(state?.text, '');
  state = applyAnswerEvent(state, ended, run.operationId, 1);
  assert.equal(state?.status, 'completed');
  assert.equal(
    applyAnswerEvent(state, { ...final, seq: 5 }, run.operationId, 1),
    state,
  );
  assert.equal(restoredAnswer(run).text, '');
  const messages = turnMessages({
    ...run,
    inputText: '问题',
    createdAt: new Date().toISOString(),
  });
  assert.equal(messageText(messages[1]!), '');
  assert.equal(
    messages[1]!.metadata?.run?.result?.answerType,
    'knowledge-excerpts',
  );
  let cancelled = applyAnswerEvent(null, start, run.operationId, 1);
  cancelled = applyAnswerEvent(
    cancelled,
    {
      ...common,
      seq: 2,
      type: 'run.ended',
      status: 'cancelled',
      reason: 'USER_CANCELLED',
      recovery: 'new_operation',
    },
    run.operationId,
    1,
  );
  assert.equal(
    applyAnswerEvent(cancelled, final, run.operationId, 1),
    cancelled,
  );
  assert.equal(
    isStreamEvent({
      ...final,
      result: { ...run.result!, text: '不允许的扩展' },
    }),
    false,
  );
});
