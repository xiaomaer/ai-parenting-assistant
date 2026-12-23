import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import type { ActionCard, ActionContext } from '@parenting/contracts';
import { ActionFields } from '../src/features/action-cards/action-fields.js';
import { FeedbackForm } from '../src/features/action-cards/feedback-form.js';
import { SelectionPreview } from '../src/features/action-cards/continue-dialog.js';
import {
  ActionDetail,
  ActionListItem,
} from '../src/features/action-cards/pages.js';
import { ActionWorkspaceProvider } from '../src/features/action-cards/workspace.js';

const card = {
  id: 'synthetic',
  version: 1,
  sourceCreatedAt: '2026-12-11T00:00:00.000Z',
  age: null,
  feedback: { attempt: 'tried', helpfulness: null, reason: '未选择的私有原因' },
} as ActionCard;

test('T12 字段具备标签；尝试与帮助程度各自选择，未知不是默认有帮助', () => {
  const fields = renderToStaticMarkup(
    createElement(ActionFields, {
      value: { title: '滚球', steps: '成人陪同', conditions: '' },
      onChange: () => {},
    }),
  );
  assert.match(fields, /行动标题/);
  assert.match(fields, /具体步骤/);
  assert.match(fields, /适用条件/);
  assert.match(fields, /maxLength="10000"/i);

  const feedbackForm = (saved: boolean) =>
    renderToStaticMarkup(
      createElement(FeedbackForm, {
        card,
        saved,
        onSavedVersionChange: () => {},
      }),
    );

  const form = feedbackForm(false);
  assert.doesNotMatch(form, /反馈已保存/);
  assert.match(feedbackForm(true), /反馈已保存/);
  assert.match(form, /已尝试不等于有帮助/);
  assert.match(form, /未填写（未知）/);
  assert.equal((form.match(/<select/g) ?? []).length, 2);
});

test('T12 外发预览仅显示已选反馈，保留当前用户检查的摘录', () => {
  const context: ActionContext = {
    actionId: 'synthetic',
    expectedVersion: 1,
    excerpt: '用户选择的步骤',
    feedbackFields: ['attempt'],
  };
  const text = renderToStaticMarkup(
    createElement(SelectionPreview, { card, context }),
  );
  assert.match(text, /用户选择的步骤/);
  assert.match(text, /已尝试/);
  assert.equal(text.includes('未选择的私有原因'), false);
});

test('T12 列表来源不可核验时不展示步骤摘要，反馈仍保留', () => {
  for (const sourceState of ['needs_review', 'unavailable'] as const) {
    const markup = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(ActionListItem, {
          card: {
            ...card,
            title: '待复核的历史行动',
            subjectName: '临时对象',
            createdAt: card.sourceCreatedAt,
            sourceState,
            steps: '不可通过列表恢复的来源正文',
          },
        }),
      ),
    );
    assert.equal(markup.includes('不可通过列表恢复的来源正文'), false);
    assert.match(markup, /已尝试/);
    assert.match(
      markup,
      sourceState === 'unavailable' ? /暂时无法核验来源/ : /来源待复核/,
    );
  }
});

test('T12 列表区分尚未记录、未尝试和暂不确定，不推断帮助程度', () => {
  const item = {
    ...card,
    title: '滚球',
    subjectName: '临时对象',
    createdAt: card.sourceCreatedAt,
    sourceState: 'available' as const,
    steps: '可见的行动步骤',
  };

  const render = (feedback: ActionCard['feedback']) =>
    renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(ActionListItem, { card: { ...item, feedback } }),
      ),
    );

  const unknown = render({ attempt: null, helpfulness: null, reason: '' });
  assert.match(unknown, /尚未记录/);
  assert.equal(unknown.includes('未尝试'), false);
  assert.equal(unknown.includes('有帮助'), false);
  const explicit = render({
    attempt: 'not_tried',
    helpfulness: 'uncertain',
    reason: '',
  });
  assert.match(explicit, /未尝试/);
  assert.match(explicit, /暂不确定/);
  assert.match(explicit, /line-clamp-2/);
  assert.match(explicit, /可见的行动步骤/);
});

test('T12 详情可独立渲染提示与页签，来源回看在页签前且异常不折叠', () => {
  for (const [sourceState, checkingSource] of [
    ['available', false],
    ['available', true],
    ['needs_review', false],
  ] as const) {
    const detailCard = {
      ...card,
      title: '行动详情',
      subjectName: '临时对象',
      createdAt: card.sourceCreatedAt,
      steps: '仅来源可用时显示的步骤',
      conditions: '',
      source: { conversationId: 'conversation' },
      references: [],
      knowledgeUsed: false,
      sourceState,
    } as unknown as ActionCard;
    const markup = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        {},
        createElement(ActionWorkspaceProvider, {
          children: createElement(ActionDetail, {
            card: detailCard,
            reload: () => {},
            checkingSource,
            onDeleted: () => {},
          }),
        }),
      ),
    );
    const trigger = markup.match(/<button([^>]*)>继续讨论<\/button>/)?.[1];
    assert.ok(trigger);
    assert.equal(
      trigger.includes('disabled=""'),
      checkingSource || sourceState !== 'available',
    );
    assert.ok(markup.indexOf('查看原会话') < markup.indexOf('role="tablist"'));
    assert.match(markup, /role="tabpanel"/);
    if (sourceState === 'available') {
      assert.match(markup, /来源回答未使用知识依据/);
      assert.match(markup, /aria-label="编辑行动"/);
    } else {
      assert.match(markup, /行动来源需要复核/);
      assert.match(markup, /来源当前无法核验/);
      assert.equal(markup.includes('来源回答未使用知识依据'), false);
      assert.equal(markup.includes('仅来源可用时显示的步骤'), false);
    }
  }
});
