import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RunView, KnowledgeReference } from '@parenting/contracts';
import { visibleReferences } from '../src/lib/knowledge-references.js';
import { turnMessages } from '../src/lib/chat-transport.js';

const reference: KnowledgeReference = {
  id: 'fixture-chunk',
  sourceId: 'fixture-source',
  title: '自编轮流卡',
  organization: '项目自编测试资料',
  excerpt: '轮流滚动软球。',
  age: { minMonths: 24, maxMonths: 35 },
  limitations: '仅供软件测试。',
  testMaterial: true,
};

test('仅已完成且核验通过的回答展示参考，待核验及各终态均不泄漏残留资料', () => {
  for (const state of [
    'verified',
    'invalidated',
    'unavailable',
    'untracked',
    undefined,
  ] as const) {
    for (const status of [
      'completed',
      'streaming',
      'running',
      'validating',
      'failed',
      'cancelled',
      'rejected',
      'limited',
    ] as const) {
      const run = {
        status,
        references: [reference],
        ...(state
          ? { knowledge: { state, reason: null, checkedAt: '2026-12-08' } }
          : {}),
      } as RunView;
      assert.deepEqual(
        visibleReferences(run),
        status === 'completed' && state === 'verified' ? [reference] : [],
      );
      assert.deepEqual(visibleReferences(run, true), []);
    }
  }
  assert.deepEqual(visibleReferences(), []);
  assert.deepEqual(
    visibleReferences({
      status: 'completed',
      knowledge: { state: 'verified', reason: null, checkedAt: '2026-12-08' },
    } as RunView),
    [],
  );
});

test('完成后的历史消息保留实际资料详情，失效元数据不能绕过显示边界', () => {
  const turn = {
    id: 'fixture-run',
    operationId: 'fixture-operation',
    inputText: '滚球怎么轮流？',
    status: 'completed',
    references: [reference],
    knowledge: { state: 'verified', reason: null, checkedAt: '2026-12-08' },
    result: null,
  } as Parameters<typeof turnMessages>[0];
  const messages = turnMessages(turn);
  assert.deepEqual(visibleReferences(messages[1]!.metadata?.run), [reference]);
  const invalid = {
    ...turn,
    knowledge: { ...turn.knowledge!, state: 'invalidated' as const },
  };
  assert.deepEqual(
    visibleReferences(turnMessages(invalid)[1]!.metadata?.run),
    [],
  );
});
