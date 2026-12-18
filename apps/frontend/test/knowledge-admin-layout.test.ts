import assert from 'node:assert/strict';
import test from 'node:test';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { KnowledgeLibraryPage } from '../src/features/knowledge-admin/library-page.js';
import { FeaturesPage } from '../src/features/knowledge-admin/features-page.js';
import { KnowledgeTestPage } from '../src/features/knowledge-admin/test-page.js';

test('资料库从链接恢复筛选，保留自由主题、格式和唯一导入入口', () => {
  const html = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      {
        initialEntries: [
          '/admin/knowledge?search=DEMO&status=internal&topic=共读&format=pdf',
        ],
      },
      createElement(KnowledgeLibraryPage),
    ),
  );
  for (const label of [
    '资料名称与来源',
    '主题',
    '适用月龄',
    '片段数',
    '状态',
    '操作',
  ])
    assert.ok(html.includes('>' + label + '<'));
  assert.match(html, /value="DEMO"/);
  assert.match(html, /value="共读"/);
  assert.match(html, /value="pdf" selected=""/);
  assert.match(html, /value="internal" selected=""/);
  assert.equal(html.match(/href="\/admin\/knowledge\/import"/g)?.length, 1);
});

test('精选知识保留独立的用途筛选与新建入口', () => {
  const html = renderToStaticMarkup(
    createElement(MemoryRouter, {}, createElement(FeaturesPage)),
  );
  for (const label of ['新建精选', '有草稿', '已用于问答', '已用于发现'])
    assert.ok(html.includes(label));
});

test('检索初始状态分开显示条件和结果，空问题禁用执行且不展示虚构命中', () => {
  const html = renderToStaticMarkup(
    createElement(MemoryRouter, {}, createElement(KnowledgeTestPage)),
  );
  assert.match(html, /测试条件/);
  assert.match(html, /检索结果/);
  assert.match(html, /type="submit"[^>]*disabled/);
  assert.doesNotMatch(html, /张合格短卡/);
});
