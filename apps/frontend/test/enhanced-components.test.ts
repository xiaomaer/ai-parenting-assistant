import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RunActivity } from '@parenting/contracts';
import { RunActivityTrace } from '../src/features/answers/run-activity.js';
import { CitedAnswer } from '../src/features/answers/cited-answer.js';

const step: RunActivity = {
  stepId: randomUUID(),
  order: 1,
  kind: 'retrieving',
  title: '查找知识资料',
  status: 'running',
  startedAt: '2026-12-10T00:00:00.000Z',
  endedAt: null,
  durationMs: null,
  summary: '',
};

test('过程组件没有空入口，生成前展开且有正文后默认收起', () => {
  const render = (items: RunActivity[], active: boolean, hasText: boolean) =>
    renderToStaticMarkup(
      createElement(RunActivityTrace, { items, active, hasText }),
    );

  assert.equal(render([], true, false), '');
  assert.match(render([step], true, false), /aria-expanded="true"/);
  assert.match(render([step], true, false), /进行中/);
  assert.match(render([step], true, true), /aria-expanded="false"/);
  const stopped = render([step], false, false);
  assert.match(stopped, /aria-expanded="false"/);
  assert.ok(!stopped.includes('animate-spin'));
});

test('引用组件最终授权前禁用真实引用，不把普通编号和外链转为资料', () => {
  const text = '普通[1]，资料[1]，外链[示例](https://example.com)';
  const citations = [
    { start: 8, end: 11, number: 1, referenceId: 'a'.repeat(64) },
  ];

  const render = (ready: boolean) =>
    renderToStaticMarkup(
      createElement(CitedAnswer, { text, citations, ready, active: false }),
    );

  const pending = render(false);
  assert.match(pending, /aria-label="查看引用 1"/);
  assert.match(pending, /disabled=""/);
  assert.equal((pending.match(/aria-label="查看引用/g) ?? []).length, 1);
  assert.ok(!pending.includes('href="https://example.com"'));
  assert.ok(!render(true).includes('disabled=""'));
});
