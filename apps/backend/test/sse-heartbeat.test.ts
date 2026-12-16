import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { test } from 'node:test';
import { withSseHeartbeat } from '../src/runs/sse-heartbeat.js';

test('SSE 空闲时发送注释心跳，等待期间只拉取一次业务事件', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const release = new EventEmitter();
  let generations = 0;

  async function* source() {
    yield 'data: started\n\n';
    generations++;
    await once(release, 'resume');
    yield 'data: completed\n\n';
  }

  const stream = withSseHeartbeat(source());
  assert.equal((await stream.next()).value, 'data: started\n\n');
  for (let index = 0; index < 2; index++) {
    const next = stream.next();
    t.mock.timers.tick(15_000);
    assert.equal((await next).value, ': heartbeat\n\n');
  }
  assert.equal(generations, 1);
  release.emit('resume');
  assert.equal((await stream.next()).value, 'data: completed\n\n');
  assert.equal((await stream.next()).done, true);
});
