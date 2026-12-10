import assert from 'node:assert/strict';
import test from 'node:test';
import {
  emptyManifest,
  getValue,
  parseKnowledgeFile,
  setValue,
} from '../src/features/knowledge-admin/form-model.js';

test('新资料不会预选允许用途或伪造复核人员', () => {
  const value = emptyManifest();
  assert.equal(getValue(value, 'permissions.storage.status'), 'unknown');
  assert.equal(
    getValue(value, 'retrievalPolicy.purposes.remoteEmbedding.status'),
    'unknown',
  );
  assert.equal(getValue(value, 'approval.approver'), '');
  const next = setValue(value, 'age.minMonths', 24);
  assert.equal(getValue(next, 'age.minMonths'), '24');
  assert.equal(getValue(value, 'age.minMonths'), '0');
});

test('读取 JSON 拒绝超限、数组和空值', () => {
  assert.throws(() => parseKnowledgeFile('{}', 512001), /500 KB/);
  assert.throws(() => parseKnowledgeFile('[]', 2));
  assert.throws(() => parseKnowledgeFile('null', 4));
  assert.deepEqual(parseKnowledgeFile('{"sourceId":"SELF-1"}', 21), {
    sourceId: 'SELF-1',
  });
});
