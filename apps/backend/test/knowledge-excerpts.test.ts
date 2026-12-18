import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  isKnowledgeExcerptsAnswer,
  isRunResult,
  isPrototypeAnswer,
  answerText,
} from '@parenting/contracts';
test('摘录结果严格区分旧生成类型，不允许自由文字、未知模板和伪造ID格式', () => {
  const result = {
    messageId: randomUUID(),
    answerType: 'knowledge-excerpts',
    templateVersion: 'knowledge-excerpts-v1',
    referenceIds: ['a'.repeat(64)],
    prototype: true,
    saveAllowed: false,
  };
  assert.equal(isRunResult(result), true);
  assert.equal(isPrototypeAnswer(result), false);
  assert.equal(answerText(result as Parameters<typeof answerText>[0]), '');
  for (const change of [
    { text: '补充建议' },
    { reasoning: '摘要' },
    { blocks: [] },
    { templateVersion: 'v2' },
    { referenceIds: [] },
    { referenceIds: ['a'.repeat(64), 'a'.repeat(64)] },
    { referenceIds: ['x'] },
    { referenceIds: Array.from({ length: 6 }, (_, i) => String(i).repeat(64)) },
    { saveAllowed: true },
  ])
    assert.equal(isKnowledgeExcerptsAnswer({ ...result, ...change }), false);
});
