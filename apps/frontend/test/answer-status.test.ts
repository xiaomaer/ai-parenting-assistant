import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  markAnswerRead,
  trackAnswer,
  trackedAnswer,
  watchAnswer,
} from '../src/lib/answer-status.js';

test('本地存储可读但写入失败时，仍能跟踪新回答并清除已读提示', (t) => {
  const original = new Map(
    ['window', 'localStorage'].map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ]),
  );

  const denied = () => {
    throw new Error('存储空间不足');
  };

  Object.defineProperties(globalThis, {
    window: { configurable: true, value: new EventTarget() },
    localStorage: {
      configurable: true,
      value: { getItem: () => 'old', setItem: denied, removeItem: denied },
    },
  });
  t.after(() => {
    for (const name of ['window', 'localStorage']) {
      const descriptor = original.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  const seen: (string | null)[] = [];
  const unsubscribe = watchAnswer('conversation', () =>
    seen.push(trackedAnswer('conversation')),
  );
  trackAnswer('conversation', 'new');
  markAnswerRead('conversation', 'old');
  assert.equal(trackedAnswer('conversation'), 'new');
  markAnswerRead('conversation', 'new');
  assert.equal(trackedAnswer('conversation'), null);
  assert.deepEqual(seen, ['new', null]);
  unsubscribe();
});
