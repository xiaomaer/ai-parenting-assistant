import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatTurn, KnowledgeValidity } from '@parenting/contracts';
import { knowledgeNotice } from '../src/lib/knowledge-notice.js';
import {
  messageReasoning,
  messageText,
  turnMessages,
} from '../src/lib/chat-transport.js';

const validity = (
  state: KnowledgeValidity['state'],
  reason: KnowledgeValidity['reason'] = null,
): KnowledgeValidity => ({ state, reason, checkedAt: '2026-12-08T00:00:00Z' });

test('历史有效性中文含义：来源失效/间接重置/临时故障/未追踪独立，核验通过不冒充正确性', () => {
  assert.equal(
    knowledgeNotice(validity('invalidated', 'SOURCE_UNAVAILABLE'))?.title,
    '回答依据已失效',
  );
  assert.equal(
    knowledgeNotice(validity('invalidated', 'CONTEXT_RESET'))?.title,
    '历史上下文已重置',
  );
  assert.equal(knowledgeNotice(validity('unavailable'))?.blocked, true);
  assert.equal(knowledgeNotice(validity('untracked'))?.blocked, false);
  assert.equal(
    knowledgeNotice(validity('untracked'))?.title,
    '这条回答未绑定知识库依据',
  );
  assert.doesNotMatch(
    knowledgeNotice(validity('untracked'))!.description,
    /历史|已失效|天气失败/,
  );
  assert.equal(knowledgeNotice(validity('verified')), null);
  assert.equal(knowledgeNotice(), null);
});

test('即使接口误带旧正文/摘要，失效与不可核验历史也不进入SDK消息，原用户问题保留', () => {
  for (const state of [
    'invalidated',
    'unavailable',
    'untracked',
    'verified',
    undefined,
  ] as const) {
    const turn = {
      id: 'fixture-run',
      operationId: 'fixture-operation',
      inputText: '虚构用户提问',
      knowledge: state ? validity(state) : undefined,
      result: {
        answerType: 'prototype',
        text: '不应闪回的旧正文',
        reasoning: '不应闪回的旧摘要',
        blocks: [],
      },
    } as unknown as ChatTurn;
    const [user, answer] = turnMessages(turn);
    assert.equal(messageText(user!), '虚构用户提问');
    const blocked = state === 'invalidated' || state === 'unavailable';
    assert.equal(messageText(answer!), blocked ? '' : '不应闪回的旧正文');
    assert.equal(messageReasoning(answer!), blocked ? '' : '不应闪回的旧摘要');
  }
});
