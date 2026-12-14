import assert from 'node:assert/strict';
import test from 'node:test';
import { Children, createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TooltipProvider } from '../src/components/ui/tooltip.js';
import { registerHooks } from 'node:module';
import type { AnswerState } from '../src/lib/answer-stream.js';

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

function copyPayload(node: ReactNode): string | undefined {
  for (const child of Children.toArray(node)) {
    if (
      !isValidElement<{
        label?: string;
        text?: string;
        children?: ReactNode;
      }>(child)
    )
      continue;
    if (['复制消息', '复制回答'].includes(child.props.label ?? ''))
      return child.props.text;
    const text = copyPayload(child.props.children);
    if (text !== undefined) return text;
  }
}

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

test('知识增强轮次的问题复制原文，回答复制正文与来源说明', () => {
  const question = '两岁半怎样轮流滚球？\n  请给一个例子。';
  const answer = '可以轮流把球滚给对方。';
  for (const retrievalStatus of [
    'matched',
    'empty',
    'unavailable',
    'skipped',
  ] as const) {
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
        answerType: 'knowledge-chat',
        policyVersion: 'knowledge-enhanced-v1',
        text: answer,
        retrievalStatus,
        knowledgeProvided: retrievalStatus === 'matched',
        citations: [],
        prototype: true,
        saveAllowed: false,
      },
    };
    for (const role of ['user', 'assistant'] as const) {
      let payload: string | undefined;

      function Probe() {
        const row = ChatMessageRow({
          message: {
            id: role === 'user' ? 'user-message' : run.id,
            role,
            parts: [
              { type: 'text', text: role === 'user' ? question : answer },
            ],
            metadata: { run },
          },
          busy: false,
        });
        payload = copyPayload(row);
        return row;
      }

      renderToStaticMarkup(
        createElement(TooltipProvider, null, createElement(Probe)),
      );
      if (role === 'user') assert.equal(payload, question, retrievalStatus);
      else {
        assert.ok(payload, retrievalStatus);
        assert.ok(payload.startsWith(`${answer}\n\n`), retrievalStatus);
        assert.equal(payload.includes(question), false);
      }
    }
  }
});

test('预报末尾仅在等待后续正文时显示正在组织回答', () => {
  const current: AnswerState = {
    runId: 'assistant-weather',
    operationId: 'operation-weather',
    version: 1,
    contextVersion: '1:0',
    mode: 'remote',
    seq: 2,
    text: '天气预报 · 杭州市',
    reasoning: '',
    blocks: [],
    final: null,
    phase: 'answering_after_weather',
    status: 'streaming',
    reason: null,
  };

  const render = (state: AnswerState) =>
    renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(ChatMessageRow, {
          current: state,
          busy: true,
          message: {
            id: current.runId,
            role: 'assistant',
            parts: [{ type: 'text', text: state.text }],
          },
        }),
      ),
    );

  assert.match(render(current), /天气预报 · 杭州市.*正在组织后续回答/s);
  assert.doesNotMatch(render({ ...current, text: '' }), /正在组织后续回答/);
  assert.doesNotMatch(
    render({
      ...current,
      phase: 'generating',
      text: current.text + '\n\n后续建议',
    }),
    /正在组织后续回答/,
  );
  assert.doesNotMatch(
    render({ ...current, status: 'cancelled', reason: 'USER_CANCELLED' }),
    /正在组织后续回答/,
  );
});
