import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  splitKnowledgeSections,
  splitKnowledgeText,
} from '../src/knowledge/text-segments.js';
import {
  knowledgeEmbeddingProfile as profile,
  embeddingProfileKey,
  parseEmbeddingProfile,
  parseEmbeddingVector,
  normalizeEmbedding,
} from '../src/knowledge/embedding-profile.js';
import { prepareKnowledgeChunks } from '../src/knowledge/chunks.js';
import { manifestHash, parseManifest } from '../src/knowledge/manifest.js';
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

test('默认profile保持Google/768维，模型和维度可配置，旧格式和未知字段拒绝', () => {
  assert.deepEqual(parseEmbeddingProfile(profile), profile);
  assert.equal(
    embeddingProfileKey(profile),
    embeddingProfileKey(Object.fromEntries(Object.entries(profile).reverse())),
  );
  assert.notEqual(
    embeddingProfileKey(profile),
    embeddingProfileKey({ ...profile, model: 'other', dimensions: 3 }),
  );
  for (const change of [
    { provider: 'fixture' },
    { model: '' },
    { dimensions: 0 },
    { dimensions: 4097 },
    { chunkingVersion: 'old' },
    { inputVersion: undefined },
    { queryTask: 'SEMANTIC_SIMILARITY' },
    { extra: true },
  ])
    assert.throws(() => parseEmbeddingProfile({ ...profile, ...change }), {
      code: 'INVALID_EMBEDDING_PROFILE',
    });
});

test('向量校验与L2归一化：维度、有限、非零和float32边界', () => {
  const input = [3, 4, ...Array(766).fill(0)];
  const vector = normalizeEmbedding(input);
  assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-6);
  assert.deepEqual(input.slice(0, 2), [3, 4]);
  for (const invalid of [
    [],
    Array(768).fill(0),
    [1, 0, 0],
    [NaN, ...Array(767).fill(0)],
    [Infinity, ...Array(767).fill(0)],
    [1e100, ...Array(767).fill(0)],
    Array(768).fill(1e-100),
  ])
    assert.throws(() => parseEmbeddingVector(invalid, profile), {
      code: 'INVALID_EMBEDDING_VECTOR',
    });
});

test('结构切分：短知识单元完整，标题路径和换行确定，不跨小节', () => {
  const text =
    '# 游戏\r\n前提。\r\n\r\n- 步骤一。\r\n- 停止条件。\r\n## 收尾\r\n整理材料。';
  assert.deepEqual(splitKnowledgeSections(text), [
    { headingPath: ['游戏'], text: '前提。\n\n- 步骤一。\n- 停止条件。' },
    { headingPath: ['游戏', '收尾'], text: '整理材料。' },
  ]);
  assert.deepEqual(
    splitKnowledgeSections(text),
    splitKnowledgeSections(text.replaceAll('\r\n', '\n')),
  );
  assert.deepEqual(splitKnowledgeText('  \n  '), []);
});

test('长小节沿语句切分，最大800码点且重叠不跨标题', () => {
  const sentence = '陪同观察孩子的兴趣，停止时尊重意愿。';
  const text = sentence.repeat(100);
  const sections = splitKnowledgeSections(
    '# 一\n' + text + '\n# 二\n独立知识点。',
  );
  const chunks = sections.filter((section) => section.headingPath[0] === '一');
  assert.ok(chunks.length > 1);
  assert.ok(
    chunks.every(
      (section) =>
        Array.from(section.text).length <= 800 && section.text.endsWith('。'),
    ),
  );
  assert.deepEqual(sections.at(-1), {
    text: '独立知识点。',
    headingPath: ['二'],
  });
  for (let index = 1; index < chunks.length; index++) {
    const previous = chunks[index - 1]!.text;
    const current = chunks[index]!.text;
    assert.ok(Array.from(current).length <= 800);
    assert.ok(previous.endsWith(current.slice(0, sentence.length)));
  }
});

test('无标点长Unicode文本有界且不截断代理对', () => {
  const text = '𠮷'.repeat(2000);
  const chunks = splitKnowledgeText(text);
  assert.ok(chunks.length > 1);
  assert.ok(
    chunks.every(
      (chunk) => Array.from(chunk).length <= 800 && /^𠮷+$/u.test(chunk),
    ),
  );
  assert.equal(splitKnowledgeText('字'.repeat(800)).length, 1);
});

test('片段绑定正文、顺序、标题路径、来源和批准身份', () => {
  const input = withFixturePolicy(
    { ...fixture, originalText: '# 第一节\n相同正文。\n# 第二节\n相同正文。' },
    [age, age],
  );
  const chunks = prepareKnowledgeChunks(input);
  assert.equal(chunks.length, 2);
  assert.notEqual(chunks[0]!.id, chunks[1]!.id);
  assert.deepEqual(chunks[1]!.headingPath, ['第二节']);
  assert.deepEqual(prepareKnowledgeChunks(input), chunks);
  for (const change of [
    { version: 'v2' },
    { title: '新标题' },
    { sourceId: 'another' },
  ]) {
    assert.notEqual(
      prepareKnowledgeChunks({ ...input, ...change })[0]!.id,
      chunks[0]!.id,
    );
    assert.notEqual(manifestHash({ ...input, ...change }), manifestHash(input));
  }
  assert.throws(
    () => parseManifest({ ...input, originalText: '未经重绑的正文。' }),
    { code: 'INVALID_MANIFEST' },
  );
});
