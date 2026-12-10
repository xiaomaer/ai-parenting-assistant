import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getChatInputNotices,
  readSafetyNotice,
  safetyNoticeHeader,
} from '@parenting/contracts';
import { startAnswer } from '../src/lib/answer-stream.js';
import { ContextRequestError } from '../src/lib/context-api.js';

test('响应头安全提示在读取错误正文前交付，非2xx保持业务错误', async (t) => {
  const notices: string[] = [];
  const response = new Response('{}', {
    status: 503,
    headers: { [safetyNoticeHeader]: 'urgent-support' },
  });
  t.mock.method(response, 'json', async () => {
    assert.deepEqual(notices, ['urgent-support']);
    return { message: '模型未开启' };
  });
  t.mock.method(globalThis, 'fetch', async () => response);
  await assert.rejects(
    startAnswer(
      'own',
      { operationId: 'op', expectedVersion: 1, message: '孩子无法呼吸' },
      AbortSignal.timeout(1000),
      () => {},
      (code) => notices.push(code),
    ),
    (error) =>
      error instanceof ContextRequestError &&
      error.status === 503 &&
      error.safetyNotice === 'urgent-support',
  );
});

test('未知服务端代码不展示，成功幂等JSON也能先取得固定提示', async (t) => {
  assert.equal(readSafetyNotice('<script>'), undefined);
  assert.deepEqual(getChatInputNotices('普通问题', 'unknown'), []);
  let count = 0;
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(JSON.stringify({ id: 'existing' }), {
        headers: {
          'content-type': 'application/json',
          [safetyNoticeHeader]: 'urgent-support',
        },
      }),
  );
  const result = await startAnswer(
    'own',
    { operationId: 'op', expectedVersion: 1, message: '孩子无法呼吸' },
    AbortSignal.timeout(1000),
    () => {},
    () => count++,
  );
  assert.equal(result?.id, 'existing');
  assert.equal(count, 1);
});

test('本地和服务端安全提示去重，已发送消息或草稿均能恢复固定文案', () => {
  for (const text of ['孩子现在喘不过气，嘴唇发青', '', '普通问题']) {
    const notices = getChatInputNotices(text, 'urgent-support');
    assert.equal(
      notices.filter((notice) => notice.kind === 'safety').length,
      1,
    );
    assert.match(notices[0]!.text, /不要等待 AI/);
  }
  assert.equal(getChatInputNotices('我怕自己\n会伤害孩子')[0]?.kind, 'safety');
});

test('取消后迟到的响应头不能更新安全提示状态', async (t) => {
  const controller = new AbortController();
  let notices = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    controller.abort();
    return new Response('{}', {
      status: 503,
      headers: { [safetyNoticeHeader]: 'urgent-support' },
    });
  });
  await assert.rejects(
    startAnswer(
      'own',
      { operationId: 'op', expectedVersion: 1, message: '孩子无法呼吸' },
      controller.signal,
      () => {},
      () => notices++,
    ),
  );
  assert.equal(notices, 0);
});
