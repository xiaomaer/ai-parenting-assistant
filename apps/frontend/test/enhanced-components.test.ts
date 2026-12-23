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
  assert.match(stopped, /已中断/);
  assert.ok(!stopped.includes('animate-spin'));
  assert.ok(!stopped.includes('data-status="running"'));
});

test('过程保留无结果、待补充、失败和停止状态，不被后续成功掩盖', () => {
  const statuses = [
    ['empty', '无匹配结果'],
    ['needs_input', '需要补充信息'],
    ['failed', '未完成'],
    ['cancelled', '已停止'],
    ['interrupted', '已中断'],
  ] as const;
  for (const [status, label] of statuses) {
    const html = renderToStaticMarkup(
      createElement(RunActivityTrace, {
        items: [
          { ...step, status, summary: '保留原始处理结果' },
          {
            ...step,
            stepId: randomUUID(),
            order: 2,
            kind: 'generating',
            title: '组织回答',
            status: 'succeeded',
          },
        ],
        active: false,
        hasText: true,
      }),
    );
    assert.match(html, new RegExp(label));
    assert.match(html, /保留原始处理结果/);
    assert.match(html, /已完成/);
    assert.ok(!html.includes('data-status="running"'));
    if (status === 'failed') assert.match(html, /data-status="error"/);
  }
});

test('上一步结束但运行仍活跃时保留过渡等待，有正文或已结束时清除', () => {
  const settled = {
    ...step,
    status: 'empty' as const,
    endedAt: step.startedAt,
    durationMs: 0,
  };

  const render = (active: boolean, hasText: boolean) =>
    renderToStaticMarkup(
      createElement(RunActivityTrace, { items: [settled], active, hasText }),
    );

  assert.match(render(true, false), /继续处理/);
  assert.match(render(true, false), /data-status="running"/);
  assert.doesNotMatch(render(true, true), /继续处理|animate-spin/);
  assert.doesNotMatch(render(false, false), /继续处理|animate-spin/);
  assert.match(render(false, false), /处理过程 · 1 项/);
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

test('流式正文不预留说明行，完成后资料说明只在正文下方出现一次', () => {
  const label = '回答参考了 1 份资料，包含 AI 组织的内容';

  const render = (ready: boolean) =>
    renderToStaticMarkup(
      createElement(CitedAnswer, {
        text: '一起看书。',
        active: !ready,
        ready,
        label,
        references: [
          {
            id: 'reading',
            sourceId: 'book',
            title: '亲子共读',
            organization: '项目自编测试资料',
            excerpt: '一起看书。',
            age: { minMonths: 0, maxMonths: 60 },
            limitations: '仅供软件测试。',
            testMaterial: true,
          },
        ],
      }),
    );

  assert.doesNotMatch(render(false), /回答参考了|实际引用资料/);
  const html = render(true);
  assert.match(
    html,
    /一起看书。.*实际引用资料.*回答参考了 1 份资料，包含 AI 组织的内容.*亲子共读/s,
  );
  assert.equal(html.split(label).length, 2);
});
