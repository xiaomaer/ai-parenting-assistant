import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safeReturnTo } from '../src/lib/routes.js';

test('登录恢复仅接受已知站内业务页面', () => {
  for (const path of [
    '/account',
    '/actions',
    '/actions/fixture',
    '/admin/knowledge',
    '/admin/knowledge/import?source=SELF-1',
    '/admin/knowledge/jobs',
    '/admin/knowledge/test',
    '/admin/knowledge/sources/SELF-1',
    '/children',
    '/children/new',
    '/children/fixture/edit',
    '/conversations',
    '/conversations/fixture',
    '/ask?child=fixture',
  ])
    assert.equal(safeReturnTo(path), path);
  for (const path of [
    undefined,
    null,
    1,
    '',
    'https://untrusted.example',
    '//untrusted.example/ask',
    '/\\untrusted.example',
    '/login',
    '/register',
    '/api/children',
    '/missing',
    '/children/../login',
  ])
    assert.equal(safeReturnTo(path), '/ask');
});
