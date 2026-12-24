import assert from 'node:assert/strict';
import { test } from 'node:test';
import config from '../vite.config.js';

test('开发和预览代理只匹配完整的 /api 路径段', async () => {
  const { server, preview } = await config({ command: 'serve', mode: 'test' });
  for (const options of [server, preview]) {
    const patterns = Object.keys(options?.proxy ?? {});

    const proxied = (path: string) =>
      patterns.some((pattern) =>
        pattern.startsWith('^')
          ? new RegExp(pattern).test(path)
          : path.startsWith(pattern),
      );

    for (const path of ['/api', '/api?x=1', '/api/', '/api/runs/id/events'])
      assert.equal(proxied(path), true, path);
    for (const path of ['/', '/ask', '/apiary', '/api-docs', '/assets/app.js'])
      assert.equal(proxied(path), false, path);
  }
});
