import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TooltipProvider } from '../src/components/ui/tooltip.js';
import { registerHooks } from 'node:module';

// 仅为服务端渲染回归忽略样式资源，组件逻辑仍真实执行。
const css = registerHooks({
  load(url, context, next) {
    return url.endsWith('.css')
      ? { format: 'module', source: '', shortCircuit: true }
      : next(url, context);
  },
});
const { ChatMessageRow } =
  await import('../src/features/answers/chat-message.js');
css.deregister();
import type { RunView } from '@parenting/contracts';

test('摘录完成的历史用户问题仍渲染原文、复制及编辑，不渲染assistant资料卡', () => {
  const run: RunView = {
    id: '00000000-0000-4000-8000-000000000001',
    conversationId: '00000000-0000-4000-8000-000000000002',
    operationId: '00000000-0000-4000-8000-000000000003',
    conversationVersion: 1,
    contextVersion: '1:0',
    mode: 'fixture',
    status: 'completed',
    reason: 'OK',
    deadline: new Date().toISOString(),
    result: {
      messageId: '00000000-0000-4000-8000-000000000004',
      answerType: 'knowledge-excerpts',
      templateVersion: 'knowledge-excerpts-v1',
      referenceIds: ['a'.repeat(64)],
      prototype: true,
      saveAllowed: false,
    },
  };
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(ChatMessageRow, {
        message: {
          id: 'user-message',
          role: 'user',
          parts: [{ type: 'text', text: '两岁半怎样轮流滚球？' }],
          metadata: { run },
        },
        busy: false,
        edit: () => {},
      }),
    ),
  );
  assert.ok(html.includes('两岁半怎样轮流滚球？'));
  assert.ok(html.includes('复制消息'));
  assert.ok(html.includes('编辑消息'));
  assert.equal(html.includes('检索到的资料'), false);
});
