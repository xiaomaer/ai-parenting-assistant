import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ActionCard, ActionContext } from '@parenting/contracts';
import { ActionFields } from '../src/features/action-cards/action-fields.js';
import { FeedbackForm } from '../src/features/action-cards/feedback-form.js';
import { SelectionPreview } from '../src/features/action-cards/continue-dialog.js';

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
  const form = renderToStaticMarkup(
    createElement(FeedbackForm, { card, onSaved: () => {} }),
  );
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
