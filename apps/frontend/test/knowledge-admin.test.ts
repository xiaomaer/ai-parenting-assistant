import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDiscoveryDraft,
  discoveryStatusLabel,
  emptyManifest,
  getValue,
  issueField,
  parseDependencies,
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

test('发现发布草稿保留已审正文和检索片段，重新填写版本及批准记录', () => {
  const original = {
    ...emptyManifest(),
    version: 'v1',
    originalText: '已核对的短卡',
    discovery: { status: 'allowed', categories: ['communication'] },
    retrievalPolicy: { chunks: [{ ordinal: 0, age: { minMonths: 24 } }] },
    approval: {
      status: 'approved',
      approver: '原批准人',
      approvedAt: '2026-12-16',
      scope: '原范围',
    },
  };
  const draft = createDiscoveryDraft(original);
  assert.equal(draft.originalText, original.originalText);
  assert.deepEqual(draft.retrievalPolicy, original.retrievalPolicy);
  assert.deepEqual(draft.discovery, original.discovery);
  assert.equal(draft.version, '');
  assert.equal(getValue(draft, 'approval.scope'), '');
  assert.equal(getValue(draft, 'approval.approver'), '');
  assert.equal(getValue(draft, 'approval.approvedAt'), '');
  assert.equal(getValue(original, 'approval.scope'), '原范围');

  const withoutDiscovery = setValue(draft, 'discovery', undefined);
  assert.equal(Object.hasOwn(withoutDiscovery, 'discovery'), false);
  assert.equal(discoveryStatusLabel(draft), '已获准用于发现');
  assert.deepEqual(withoutDiscovery.retrievalPolicy, original.retrievalPolicy);
});

test('发现用途区分未设置、待核查和不允许展示', () => {
  assert.equal(discoveryStatusLabel(emptyManifest()), '未设置');
  assert.equal(
    discoveryStatusLabel({ discovery: { status: 'unknown' } }),
    '待核查',
  );
  assert.equal(
    discoveryStatusLabel({ discovery: { status: 'denied' } }),
    '不允许展示',
  );
});

test('依赖草稿允许留空，拒绝无效 JSON 与非数组，保留版本绑定', () => {
  assert.deepEqual(parseDependencies('  '), []);
  assert.throws(() => parseDependencies('{'), /格式无效/);
  assert.throws(() => parseDependencies('{}'), /JSON 数组/);
  const bindings = [
    { sourceId: 'CARD-1', version: 'v2', hash: 'a'.repeat(64) },
  ];
  assert.deepEqual(parseDependencies(JSON.stringify(bindings)), bindings);
});

test('预检将字段指向对应的录入步骤，未知路径保留原始提示', () => {
  assert.deepEqual(issueField('age.maxMonths'), { step: 0, label: '最大月龄' });
  assert.equal(issueField('topics.1')?.step, 0);
  assert.deepEqual(issueField('permissions.storage.checkedAt'), {
    step: 1,
    label: '本地存储 · 用途核查日期',
  });
  assert.equal(issueField('discovery.categories.0')?.step, 1);
  assert.equal(issueField('approval.scope')?.step, 2);
  assert.equal(issueField('dependencies.0.hash')?.step, 2);
  assert.equal(issueField('manifest'), null);
});
