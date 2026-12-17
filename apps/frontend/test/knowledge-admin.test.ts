import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { readAge } from '../src/features/knowledge-admin/library-ui.js';
import { KnowledgeImportPage } from '../src/features/knowledge-admin/import-page.js';

test('新资料不预选存储或模型处理许可', () => {
  const html = renderToStaticMarkup(
    createElement(MemoryRouter, {}, createElement(KnowledgeImportPage)),
  );
  assert.match(html, /已获存储许可/);
  assert.match(html, /允许远程向量化/);
  assert.doesNotMatch(html, /checked=""/);
});
test('空月龄不扩大为全年龄，允许 0 月，拒绝单边和倒序', () => {
  const form = new FormData();
  assert.equal(readAge(form), null);
  form.set('min', '0');
  assert.throws(() => readAge(form));
  form.set('max', '0');
  assert.deepEqual(readAge(form), { minMonths: 0, maxMonths: 0 });
  form.set('min', '24');
  assert.throws(() => readAge(form));
});
