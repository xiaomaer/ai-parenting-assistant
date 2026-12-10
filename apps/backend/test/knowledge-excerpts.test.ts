import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  isKnowledgeExcerptsAnswer,
  isRunResult,
  isPrototypeAnswer,
  answerText,
} from '@parenting/contracts';
import { approvedKnowledge } from './helpers/knowledge-database.js';
import { prepareKnowledgeChunks } from '../src/knowledge/chunks.js';
import { completeShortCard } from '../src/knowledge/excerpts.js';

test('完整短卡：Unicode 边界、换行、条件与否定全文保留，不截取长文或丢失标题', () => {
  for (const text of [
    '字'.repeat(800),
    '𠮷'.repeat(800),
    '条件：成人陪同。\r\n\r\n不要抛球。',
  ]) {
    const manifest = approvedKnowledge('short', text);
    const chunk = prepareKnowledgeChunks(manifest)[0]!;
    assert.equal(completeShortCard(manifest, chunk), true);
    // JSONB 不保证对象属性顺序。
    assert.equal(
      completeShortCard(
        manifest,
        Object.fromEntries(Object.entries(chunk).reverse()) as typeof chunk,
      ),
      true,
    );
    for (const change of [
      { text: chunk.text + '额外建议' },
      { sourceHash: 'a'.repeat(64) },
      { id: 'b'.repeat(64) },
      { age: { minMonths: 12, maxMonths: 24 } },
      { limitations: '另一限制' },
    ])
      assert.equal(completeShortCard(manifest, { ...chunk, ...change }), false);
  }
  for (const text of [
    '字'.repeat(801),
    '# 必须陪同\n正文。',
    '第一节。'.repeat(500),
  ]) {
    const manifest = approvedKnowledge('not-whole', text);
    assert.equal(
      completeShortCard(manifest, prepareKnowledgeChunks(manifest)[0]!),
      false,
    );
  }
  const input = approvedKnowledge('missing');
  assert.throws(() =>
    completeShortCard(
      { ...input, originalText: null },
      prepareKnowledgeChunks(input)[0]!,
    ),
  );
});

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
