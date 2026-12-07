import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { manifestHash, parseManifest } from '../src/knowledge/manifest.js';
import { prepareKnowledgeChunks } from '../src/knowledge/chunks.js';
import { usableKnowledgeChunks } from '../src/knowledge/usage-policy.js';
import { resolveKnowledgeCitations } from '../src/knowledge/citations.js';
import { withFixturePolicy } from './helpers/knowledge-policy-fixture.js';

const legacy = JSON.parse(
  await readFile(
    new URL(
      '../../../tests/fixtures/knowledge-fictional.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const generalAge = { minMonths: 0, maxMonths: 72 };

const approved = () => withFixturePolicy(legacy, [generalAge]);

test('T05 策略：旧清单哈希兼容，缺失策略不补批准或精确年龄', () => {
  assert.equal(
    manifestHash(legacy),
    'aafaa8b712cac4874c41875cd742e660e5defdf7befb12b50046728d1ec16a8a',
  );
  assert.equal('retrievalPolicy' in parseManifest(legacy), false);
  assert.equal(prepareKnowledgeChunks(legacy)[0]!.age, null);
  for (const purpose of [
    'localRetrieval',
    'remoteEmbedding',
    'remoteGeneration',
  ])
    assert.deepEqual(usableKnowledgeChunks([legacy], purpose), []);
  const ids = prepareKnowledgeChunks(legacy).map((chunk) => chunk.id);
  assert.throws(() => resolveKnowledgeCitations(ids, ids, [legacy], null), {
    code: 'CITATION_UNAVAILABLE',
  });
});

test('T05 策略：精确片段数量、顺序、哈希、年龄及复核日期必须有效', () => {
  const good = approved();
  assert.ok(parseManifest(good).retrievalPolicy);
  const chunk = good.retrievalPolicy.chunks[0]!;
  for (const chunks of [
    [],
    [chunk, chunk],
    [{ ...chunk, ordinal: 1 }],
    [{ ...chunk, textHash: 'a'.repeat(64) }],
    [{ ...chunk, age: { minMonths: 25, maxMonths: 24 } }],
    [{ ...chunk, age: { minMonths: -1, maxMonths: 72 } }],
  ])
    assert.throws(
      () =>
        parseManifest({
          ...good,
          retrievalPolicy: { ...good.retrievalPolicy, chunks },
        }),
      { code: 'INVALID_MANIFEST' },
    );
  for (const change of [
    { chunkingVersion: 'paragraph-v2' },
    { review: { reviewer: '', reviewedAt: '2026-12-07' } },
    { review: { reviewer: '虚构复核', reviewedAt: '2026-12-08' } },
    {
      purposes: {
        ...good.retrievalPolicy.purposes,
        remoteEmbedding: undefined,
      },
    },
  ])
    assert.throws(
      () =>
        parseManifest({
          ...good,
          retrievalPolicy: { ...good.retrievalPolicy, ...change },
        }),
      { code: 'INVALID_MANIFEST' },
    );
  assert.throws(
    () => parseManifest({ ...good, originalText: '未经重绑的虚构新正文。' }),
    { code: 'INVALID_MANIFEST' },
  );
  assert.throws(
    () => parseManifest({ ...good, age: { minMonths: 12, maxMonths: 24 } }),
    { code: 'INVALID_MANIFEST' },
  );
  const changed = structuredClone(good);
  changed.retrievalPolicy.purposes.localRetrieval.checkedAt = '2026-12-08';
  assert.throws(() => parseManifest(changed), { code: 'INVALID_MANIFEST' });
});

test('T05 策略：三用途独立，unknown/denied拒绝，embedding还须原许可', () => {
  const input = approved();
  assert.equal(usableKnowledgeChunks([input], 'localRetrieval').length, 1);
  for (const purpose of ['remoteEmbedding', 'remoteGeneration'])
    assert.deepEqual(usableKnowledgeChunks([input], purpose), []);
  const remote = structuredClone(input);
  remote.retrievalPolicy.purposes.remoteEmbedding.status = 'allowed';
  remote.retrievalPolicy.purposes.remoteGeneration.status = 'allowed';
  assert.deepEqual(usableKnowledgeChunks([remote], 'remoteEmbedding'), []);
  assert.equal(usableKnowledgeChunks([remote], 'remoteGeneration').length, 1);
  remote.permissions.embedding.status = 'allowed';
  assert.equal(usableKnowledgeChunks([remote], 'remoteEmbedding').length, 1);
  for (const purpose of [
    'localRetrieval',
    'remoteEmbedding',
    'remoteGeneration',
  ] as const) {
    for (const status of ['unknown', 'denied'] as const) {
      const blocked = structuredClone(remote);
      blocked.retrievalPolicy.purposes[purpose].status = status;
      assert.deepEqual(usableKnowledgeChunks([blocked], purpose), []);
    }
  }
  assert.throws(() => usableKnowledgeChunks([input], 'approval.scope'), {
    code: 'INVALID_KNOWLEDGE_PURPOSE',
  });
});

test('T05 策略：来源级全龄不能扩成片段全龄，引用按片段年龄判断', () => {
  const input = withFixturePolicy(
    {
      ...legacy,
      originalText: '六个月虚构段。\n\n两岁虚构段。\n\n全龄虚构段。',
    },
    [
      { minMonths: 6, maxMonths: 6 },
      { minMonths: 24, maxMonths: 24 },
      generalAge,
    ],
  );
  const chunks = usableKnowledgeChunks([input], 'localRetrieval');
  assert.deepEqual(
    chunks.map((chunk) => chunk.age),
    input.retrievalPolicy.chunks.map((chunk) => chunk.age),
  );
  const ids = chunks.map((chunk) => chunk.id);
  assert.equal(
    resolveKnowledgeCitations([ids[0], ids[2]], ids, [input], 6).length,
    2,
  );
  assert.equal(
    resolveKnowledgeCitations([ids[1], ids[2]], ids, [input], 24).length,
    2,
  );
  assert.equal(
    resolveKnowledgeCitations([ids[2]], ids, [input], null).length,
    1,
  );
  for (const age of [7, 24, null])
    assert.throws(
      () => resolveKnowledgeCitations([ids[0]], ids, [input], age),
      { code: 'CITATION_UNAVAILABLE' },
    );
  const narrowed = structuredClone(input);
  narrowed.retrievalPolicy.chunks[0]!.age = { minMonths: 7, maxMonths: 7 };
  assert.notEqual(manifestHash(narrowed), manifestHash(input));
  assert.notEqual(prepareKnowledgeChunks(narrowed)[0]!.id, chunks[0]!.id);
});

test('T05 策略：完整依赖用途/版本/哈希逐用途传播，独立资料保持', () => {
  const support = approved();
  support.sourceId = 'TEST-SUPPORT';
  const carrier = approved();
  carrier.sourceId = 'TEST-CARRIER';
  carrier.dependencies = [
    {
      sourceId: support.sourceId,
      version: support.version,
      hash: manifestHash(support),
    },
  ];
  const independent = approved();
  independent.sourceId = 'TEST-INDEPENDENT';
  assert.equal(
    usableKnowledgeChunks([support, carrier, independent], 'localRetrieval')
      .length,
    3,
  );
  const blocked = structuredClone(support);
  blocked.retrievalPolicy.purposes.localRetrieval.status = 'denied';
  const rebound = {
    ...carrier,
    dependencies: [
      {
        sourceId: blocked.sourceId,
        version: blocked.version,
        hash: manifestHash(blocked),
      },
    ],
  };
  assert.deepEqual(
    usableKnowledgeChunks(
      [blocked, rebound, independent],
      'localRetrieval',
    ).map((chunk) => chunk.sourceId),
    [independent.sourceId],
  );
  assert.deepEqual(
    usableKnowledgeChunks([carrier, independent], 'localRetrieval').map(
      (chunk) => chunk.sourceId,
    ),
    [independent.sourceId],
  );
  assert.deepEqual(
    usableKnowledgeChunks(
      [blocked, carrier, independent],
      'localRetrieval',
    ).map((chunk) => chunk.sourceId),
    [independent.sourceId],
  );
  assert.throws(
    () => usableKnowledgeChunks([support, support], 'localRetrieval'),
    { code: 'INVALID_SOURCE_SNAPSHOT' },
  );
});

test('T05 策略：远程用途限制沿依赖传播，不改变本地用途；中文正文重新绑定', () => {
  const support = approved();
  support.sourceId = 'REMOTE-SUPPORT';
  support.retrievalPolicy.purposes.remoteGeneration.status = 'allowed';
  const carrier = approved();
  carrier.sourceId = 'REMOTE-CARRIER';
  carrier.retrievalPolicy.purposes.remoteGeneration.status = 'allowed';
  carrier.dependencies = [
    {
      sourceId: support.sourceId,
      version: support.version,
      hash: manifestHash(support),
    },
  ];
  assert.equal(
    usableKnowledgeChunks([carrier, support], 'remoteGeneration').length,
    2,
  );
  support.retrievalPolicy.purposes.remoteGeneration.status = 'unknown';
  carrier.dependencies[0]!.hash = manifestHash(support);
  assert.deepEqual(
    usableKnowledgeChunks([carrier, support], 'remoteGeneration'),
    [],
  );
  assert.equal(
    usableKnowledgeChunks([carrier, support], 'localRetrieval').length,
    2,
  );
  const chinese = approved();
  chinese.chineseText = '另一份经过虚构确认的中文正文。';
  chinese.permissions.adaptation.status = 'allowed';
  assert.throws(() => parseManifest(chinese), { code: 'INVALID_MANIFEST' });
  const rebound = withFixturePolicy(chinese, [generalAge]);
  assert.equal(
    usableKnowledgeChunks([rebound], 'localRetrieval')[0]!.text,
    chinese.chineseText,
  );
});
