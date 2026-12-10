import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from '../src/db/client.js';
import { knowledgeAdminAccounts } from '../src/knowledge/admin/config.js';
import { preflight } from '../src/knowledge/admin/inspection.js';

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

test('无效预检返回字段路径而不连接数据库或输出原始正文', async () => {
  const result = await preflight(
    {} as Database,
    { title: '不完整资料' },
    false,
  );
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) => issue.path === 'sourceId'));
  assert.equal(result.manifest, null);
  assert.equal(result.hash, null);
});
