import assert from 'node:assert/strict';
import test from 'node:test';
import { knowledgeAdminAccounts } from '../src/knowledge/admin/config.js';

test('管理白名单默认关闭且不会把第一个账号自动设为管理员', () => {
  assert.equal(knowledgeAdminAccounts({}).size, 0);
  assert.deepEqual(
    [
      ...knowledgeAdminAccounts({
        KNOWLEDGE_ADMIN_ACCOUNT_IDS: ' owner-a, ,owner-b,owner-a ',
      }),
    ],
    ['owner-a', 'owner-b'],
  );
});
