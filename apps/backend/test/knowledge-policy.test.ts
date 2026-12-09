import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseManifest, manifestHash } from '../src/knowledge/manifest.js';
import { prepareKnowledgeChunks } from '../src/knowledge/chunks.js';
import { usableKnowledgeChunks } from '../src/knowledge/usage-policy.js';
import { withFixturePolicy } from './helpers/knowledge-policy-fixture.js';

const fixture = JSON.parse(
  await readFile(
    new URL(
      '../../../tests/fixtures/knowledge-fictional.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const age = { minMonths: 0, maxMonths: 72 };
const purposes = [
  'localRetrieval',
  'remoteEmbedding',
  'remoteRerank',
  'remoteGeneration',
] as const;

const approved = () => withFixturePolicy(fixture, [age]);

test('无检索策略不补用途和精确年龄，不能进入检索', () => {
  assert.equal(prepareKnowledgeChunks(fixture)[0]!.age, null);
  for (const purpose of purposes)
    assert.deepEqual(usableKnowledgeChunks([fixture], purpose), []);
});

test('当前策略要求四项用途、准确片段顺序/哈希/年龄及有效复核日期', () => {
  const input = approved();
  for (const change of [
    { chunkingVersion: 'old' },
    {
      purposes: { ...input.retrievalPolicy.purposes, remoteRerank: undefined },
    },
    { chunks: [] },
    { chunks: [{ ...input.retrievalPolicy.chunks[0], ordinal: 1 }] },
    {
      chunks: [
        { ...input.retrievalPolicy.chunks[0], textHash: 'a'.repeat(64) },
      ],
    },
    {
      chunks: [
        {
          ...input.retrievalPolicy.chunks[0],
          age: { minMonths: 73, maxMonths: 73 },
        },
      ],
    },
    { review: { reviewer: '测试', reviewedAt: '2026-12-08' } },
  ])
    assert.throws(
      () =>
        parseManifest({
          ...input,
          retrievalPolicy: { ...input.retrievalPolicy, ...change },
        }),
      { code: 'INVALID_MANIFEST' },
    );
});

test('四项用途独立，unknown/denied拒绝，embedding还需原许可', () => {
  const input = approved();
  assert.equal(usableKnowledgeChunks([input], 'localRetrieval').length, 1);
  for (const purpose of purposes.slice(1))
    assert.deepEqual(usableKnowledgeChunks([input], purpose), []);
  for (const purpose of purposes)
    input.retrievalPolicy.purposes[purpose].status = 'allowed';
  assert.deepEqual(usableKnowledgeChunks([input], 'remoteEmbedding'), []);
  input.permissions.embedding.status = 'allowed';
  for (const purpose of purposes) {
    assert.equal(usableKnowledgeChunks([input], purpose).length, 1);
    for (const status of ['unknown', 'denied'] as const) {
      const denied = structuredClone(input);
      denied.retrievalPolicy.purposes[purpose].status = status;
      assert.deepEqual(usableKnowledgeChunks([denied], purpose), []);
    }
  }
  assert.throws(() => usableKnowledgeChunks([input], 'approval.scope'), {
    code: 'INVALID_KNOWLEDGE_PURPOSE',
  });
});

test('来源缺失、换版、哈希不符、完整依赖用途和循环均拒绝，独立来源保持', () => {
  const support = { ...approved(), sourceId: 'SUPPORT' };
  const carrier = {
    ...approved(),
    sourceId: 'CARRIER',
    dependencies: [
      {
        sourceId: support.sourceId,
        version: support.version,
        hash: manifestHash(support),
      },
    ],
  };
  const independent = { ...approved(), sourceId: 'INDEPENDENT' };
  assert.equal(
    usableKnowledgeChunks([carrier, support, independent], 'localRetrieval')
      .length,
    3,
  );
  for (const sources of [
    [carrier, independent],
    [carrier, { ...support, version: 'new' }, independent],
    [carrier, { ...support, title: 'changed' }, independent],
  ])
    assert.ok(
      !usableKnowledgeChunks(sources, 'localRetrieval').some(
        (chunk) => chunk.sourceId === 'CARRIER',
      ) &&
        usableKnowledgeChunks(sources, 'localRetrieval').some(
          (chunk) => chunk.sourceId === 'INDEPENDENT',
        ),
    );
  support.retrievalPolicy.purposes.localRetrieval.status = 'denied';
  carrier.dependencies[0]!.hash = manifestHash(support);
  assert.deepEqual(
    usableKnowledgeChunks(
      [support, carrier, independent],
      'localRetrieval',
    ).map((chunk) => chunk.sourceId),
    ['INDEPENDENT'],
  );
  assert.throws(
    () => usableKnowledgeChunks([support, support], 'localRetrieval'),
    { code: 'INVALID_SOURCE_SNAPSHOT' },
  );
});

test('精确年龄与批准内容改变都会改变身份，中文正文须重新复核绑定', () => {
  const input = approved();
  const changed = structuredClone(input);
  changed.retrievalPolicy.chunks[0]!.age = { minMonths: 6, maxMonths: 6 };
  assert.notEqual(
    prepareKnowledgeChunks(changed)[0]!.id,
    prepareKnowledgeChunks(input)[0]!.id,
  );
  const chinese = {
    ...input,
    chineseText: '新中文正文。',
    permissions: {
      ...input.permissions,
      adaptation: {
        ...input.permissions.adaptation,
        status: 'allowed' as const,
      },
    },
  };
  assert.throws(() => parseManifest(chinese), { code: 'INVALID_MANIFEST' });
  assert.equal(
    prepareKnowledgeChunks(withFixturePolicy(chinese, [age]))[0]!.text,
    chinese.chineseText,
  );
});
