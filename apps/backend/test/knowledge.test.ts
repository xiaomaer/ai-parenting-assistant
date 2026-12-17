import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import {
  parseManifest,
  manifestHash,
  type KnowledgeManifest,
} from '../src/knowledge/manifest.js';
import { KnowledgeError } from '../src/knowledge/errors.js';

const fixturePath = fileURLToPath(
  new URL('../../../tests/fixtures/knowledge-fictional.json', import.meta.url),
);
const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
const exec = promisify(execFile);

test('T04 清单：未知日期、零月和六岁边界合法，私有类型及缺项拒绝', () => {
  assert.equal(parseManifest(fixture).publishedAt, 'unknown');
  for (const change of [
    { originalText: '真实联系方式：parent@example.com' },
    { originalText: '孩子家长电话：13800138000' },
    { kind: 'private-memory' },
    { maintainer: '' },
    { approval: { ...fixture.approval, status: 'pending' } },
    { age: { minMonths: -1, maxMonths: 72 } },
    { age: { minMonths: 12, maxMonths: 1 } },
    { age: { minMonths: 0, maxMonths: 73 } },
    { publishedAt: '2026-02-30' },
    { contentReview: { reviewer: '', reviewedAt: '2026-12-07' } },
    { url: 'https://user:secret@example.invalid' },
    { ownerId: 'private-owner' },
  ])
    assert.throws(
      () => parseManifest({ ...fixture, ...change }),
      KnowledgeError,
    );
});

test('T04 清单：存储、翻译和专业复核分别校验，向量不默认获准', () => {
  const data = parseManifest(fixture);
  assert.equal(data.permissions.embedding.status, 'denied');
  assert.throws(
    () => parseManifest({ ...data, chineseText: '未授权整理' }),
    KnowledgeError,
  );
  assert.throws(
    () =>
      parseManifest({
        ...data,
        permissions: {
          ...data.permissions,
          storage: { ...data.permissions.storage, status: 'unknown' },
        },
      }),
    KnowledgeError,
  );
  assert.throws(
    () =>
      parseManifest({
        ...data,
        professionalReview: { required: true, reason: '需要复核' },
      }),
    KnowledgeError,
  );
  assert.throws(
    () =>
      parseManifest({
        ...data,
        contentReview: { reviewer: '测试者', reviewedAt: '2026-12-08' },
      }),
    KnowledgeError,
  );
  const reviewed = {
    ...data,
    chineseText: '单独批准的整理',
    permissions: {
      ...data.permissions,
      adaptation: { ...data.permissions.adaptation, status: 'allowed' },
    },
    professionalReview: {
      required: true,
      reason: '测试',
      reviewer: '虚构专业复核者',
      reviewedAt: '2026-12-07',
    },
  };
  assert.equal(parseManifest(reviewed).chineseText, reviewed.chineseText);
});

test('T04 校验值覆盖内容、范围、许可与批准，字段次序不影响结果', () => {
  const data = parseManifest(fixture);
  assert.equal(
    manifestHash(data),
    manifestHash(
      Object.fromEntries(Object.entries(data).reverse()) as KnowledgeManifest,
    ),
  );
  for (const change of [
    { originalText: '不同正文' },
    { limitations: '不同限制' },
    { age: { minMonths: 1, maxMonths: 72 } },
    { approval: { ...data.approval, approver: '另一位测试者' } },
  ])
    assert.notEqual(manifestHash(data), manifestHash({ ...data, ...change }));
});

test('T04 依赖：绑定版本及哈希，旧清单哈希不变，无效声明拒绝', () => {
  assert.equal(
    manifestHash(fixture),
    'aafaa8b712cac4874c41875cd742e660e5defdf7befb12b50046728d1ec16a8a',
  );
  assert.equal('dependencies' in parseManifest(fixture), false);
  const dependency = {
    sourceId: 'SUPPORT',
    version: 'v1',
    hash: 'a'.repeat(64),
  };
  const dependent = { ...fixture, dependencies: [dependency] };
  assert.deepEqual(parseManifest(dependent).dependencies, [dependency]);
  assert.notEqual(manifestHash(fixture), manifestHash(dependent));
  for (const change of [
    { version: 'v2' },
    { hash: 'b'.repeat(64) },
    { sourceId: 'OTHER' },
  ])
    assert.notEqual(
      manifestHash(dependent),
      manifestHash({
        ...dependent,
        dependencies: [{ ...dependency, ...change }],
      }),
    );
  for (const dependencies of [
    [dependency, dependency],
    [{ ...dependency, sourceId: fixture.sourceId }],
    [{ ...dependency, sourceId: 'invalid/id' }],
    [{ ...dependency, hash: 'invalid' }],
    [{ sourceId: 'SUPPORT', version: 'v1' }],
    [{ ...dependency, execute: 'PRIVATE_INSTRUCTION' }],
    Array.from({ length: 21 }, (_, i) => ({
      ...dependency,
      sourceId: `source-${i}`,
    })),
  ])
    assert.throws(
      () => parseManifest({ ...fixture, dependencies }),
      KnowledgeError,
    );
});

test('T04 validate 子进程不连接数据库 / 网络，错误不回显正文或未知字段', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'parenting-knowledge-unit-'));
  const guard = join(folder, 'guard.mjs');
  await writeFile(
    guard,
    "import net from 'node:net'; net.Socket.prototype.connect = () => { throw new Error('NETWORK_FORBIDDEN'); }; globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN'); };\n",
  );
  const cli = fileURLToPath(
    new URL('../src/knowledge/cli.ts', import.meta.url),
  );

  const run = async (args: string[]) => {
    try {
      return {
        ...(await exec(
          process.execPath,
          ['--import', 'tsx', '--import', guard, cli, ...args],
          {
            env: {
              ...process.env,
              DATABASE_URL: 'intentionally-invalid',
              GOOGLE_GENERATIVE_AI_API_KEY: 'SECRET_SENTINEL',
            },
            timeout: 15000,
          },
        )),
        code: 0,
      };
    } catch (error) {
      return error as Error & { code: number; stdout: string; stderr: string };
    }
  };

  try {
    const result = await run(['validate', '--file', fixturePath]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).valid, true);
    const bad = join(folder, 'bad.json');
    await writeFile(
      bad,
      JSON.stringify({
        ...fixture,
        kind: 'private-memory',
        originalText: 'PRIVATE_BODY_SENTINEL',
        approval: null,
      }),
    );
    const failure = await run(['validate', '--file', bad]);
    assert.equal(failure.code, 1);
    assert.equal(JSON.parse(failure.stderr).code, 'INVALID_MANIFEST');
    assert.doesNotMatch(
      failure.stderr,
      /PRIVATE_BODY_SENTINEL|SECRET_SENTINEL/,
    );
    await writeFile(bad, '{SECRET_SENTINEL');
    assert.equal(
      JSON.parse((await run(['validate', '--file', bad])).stderr).code,
      'INVALID_FILE',
    );
    for (const command of ['import', 'withdraw', 'index', 'status'])
      assert.equal(
        JSON.parse((await run([command])).stderr).code,
        'INVALID_ARGUMENTS',
      );
    assert.equal(
      JSON.parse((await run(['validate', '--source', 'FIXTURE'])).stderr).code,
      'INVALID_ARGUMENTS',
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
