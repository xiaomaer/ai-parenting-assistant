import assert from 'node:assert/strict';
import test from 'node:test';
import type { KnowledgeSourceSummary } from '@parenting/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { KnowledgeLibraryPage } from '../src/features/knowledge-admin/library-page.js';
import { SourceStatus } from '../src/features/knowledge-admin/source-ui.js';
import { KnowledgeTestPage } from '../src/features/knowledge-admin/test-page.js';

test('资料库从链接恢复筛选，保留自由主题、零月龄和唯一导入入口', () => {
  const html = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      {
        initialEntries: [
          '/admin/knowledge?search=DEMO&filter=blocked&topic=共读&months=0',
        ],
      },
      createElement(KnowledgeLibraryPage),
    ),
  );
  assert.match(html, /value="DEMO"/);
  assert.match(html, /value="共读"/);
  assert.match(html, /value="0"/);
  assert.match(html, /value="blocked" selected=""/);
  assert.equal(html.match(/href="\/admin\/knowledge\/import"/g)?.length, 1);
});

test('索引与短卡都完整时仍以服务端问答资格和撤下状态为准', () => {
  const source: KnowledgeSourceSummary = {
    sourceId: 'DEMO',
    title: '共读',
    organization: '示例',
    status: 'active',
    currentVersion: 'v1',
    revision: 1,
    hash: null,
    age: null,
    topics: [],
    readiness: {
      eligible: false,
      indexed: true,
      completeCard: true,
      purposes: false,
      reasons: ['用途待核查'],
    },
  };

  const render = () =>
    renderToStaticMarkup(createElement(SourceStatus, { source }));

  assert.match(render(), /需要处理/);
  source.readiness.eligible = true;
  source.readiness.purposes = true;
  source.readiness.reasons = [];
  assert.match(render(), /具备问答资格/);
  source.status = 'withdrawn';
  assert.match(render(), /已撤下/);
});

test('检索初始状态分开显示条件和结果，空问题禁用执行且不展示虚构命中', () => {
  const html = renderToStaticMarkup(createElement(KnowledgeTestPage));
  assert.match(html, /测试条件/);
  assert.match(html, /检索结果/);
  assert.match(html, /type="submit"[^>]*disabled/);
  assert.doesNotMatch(html, /张合格短卡/);
});
