import { kbSources, kbChunks } from '../../src/db/schema.js';
import {
  profile,
  provider,
  hash,
  embedDocument,
} from '../../src/knowledge/admin/common.js';
import { segment, paragraphs } from '../../src/knowledge/admin/segment.js';
import type { KnowledgeServices } from '../../src/knowledge/clients.js';
import type { SourceInput } from '@parenting/contracts';
import type { Database } from '../../src/db/client.js';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { TestContext } from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from '../../src/db/client.js';
import { readDatabaseUrl } from '../../src/config.js';
import type { KnowledgeManifest } from '../../src/knowledge/manifest.js';
import { splitKnowledgeText } from '../../src/knowledge/text-segments.js';
import { withFixturePolicy } from './knowledge-policy-fixture.js';

export const knowledgeMigrations = fileURLToPath(
  new URL('../../src/db/migrations', import.meta.url),
);
const fixture = JSON.parse(
  await readFile(
    new URL(
      '../../../../tests/fixtures/knowledge-fictional.json',
      import.meta.url,
    ),
    'utf8',
  ),
);

export async function createKnowledgeDatabase(
  t: TestContext,
  migrationsFolder = knowledgeMigrations,
) {
  const adminUrl = new URL(
    readDatabaseUrl({ DATABASE_URL: process.env.TEST_DATABASE_URL }),
  );
  assert.match(adminUrl.pathname, /_test$/);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(adminUrl.hostname));
  const admin = createDatabase(adminUrl.toString());
  const name = `parenting_rag_${randomUUID().replaceAll('-', '')}_test`;
  try {
    await admin.pool.query(`CREATE DATABASE "${name}"`);
  } catch (error) {
    await admin.pool.end();
    throw error;
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const connection = createDatabase(url.toString());
  const cleanup: (() => Promise<unknown>)[] = [];
  t.after(async () => {
    try {
      for (const close of cleanup) await close();
    } finally {
      try {
        await connection.pool.end();
        await admin.pool.query(`DROP DATABASE "${name}"`);
        const remaining = await admin.pool.query(
          'SELECT datname FROM pg_database WHERE datname=$1',
          [name],
        );
        assert.equal(remaining.rowCount, 0);
      } finally {
        await admin.pool.end();
      }
    }
  });
  await migrate(connection.db, { migrationsFolder });
  return { ...connection, url, cleanup };
}

export function testVector(x = 1, y = 0, z = 0) {
  return [x, y, z, ...Array(765).fill(0)];
}

export function allowRemoteKnowledge<
  T extends KnowledgeManifest & {
    retrievalPolicy: NonNullable<KnowledgeManifest['retrievalPolicy']>;
  },
>(input: T): T {
  const value = structuredClone(input);
  value.permissions.embedding.status = 'allowed';
  for (const permission of Object.values(value.retrievalPolicy.purposes))
    permission.status = 'allowed';
  return value;
}

export function approvedKnowledge(
  sourceId: string,
  text = '自编虚构知识，成人陪同并尊重停止意愿。',
  age = { minMonths: 0, maxMonths: 72 },
) {
  return allowRemoteKnowledge(
    withFixturePolicy(
      { ...fixture, sourceId, originalText: text, age },
      splitKnowledgeText(text).map(() => ({ ...age })),
    ),
  );
}

export async function resetKnowledge(
  pool: ReturnType<typeof createDatabase>['pool'],
) {
  await pool.query(
    'TRUNCATE kb_sources, kb_chunks, kb_features, kb_feature_versions, run_knowledge',
  );
}

export async function seedLibrary(
  db: Database,
  card: KnowledgeManifest,
  embedding: number[] | null = testVector(),
  k: KnowledgeServices = {
    rerank: null,
    minimumScore: 0,
    embed: async () => testVector(),
  },
) {
  const meta: SourceInput = {
    requestKey: randomUUID(),
    title: card.title,
    author: card.organization,
    origin: card.url,
    format: 'paste',
    topic: '',
    storage: true,
    purpose: 'both',
    embedding: true,
    generation:
      card.retrievalPolicy?.purposes.remoteGeneration.status === 'allowed',
    rerank: card.retrievalPolicy?.purposes.remoteRerank.status === 'allowed',
    age: card.age,
    ageBasis: '测试',
    review: 'reviewed',
    reviewBasis: '虚构复核',
  };
  const text = card.chineseText ?? card.originalText!;
  const passages = segment(
    paragraphs(text),
    meta,
    card.sourceId,
    hash(text),
    !!k.rerank,
  );
  await db.insert(kbSources).values({
    id: card.sourceId,
    account: 'fixture',
    metadata: meta,
    identity: meta.requestKey,
    requestKey: meta.requestKey,
    provider: provider(k),
    status: 'ready',
    stage: 'done',
    hash: hash(text),
    count: passages.length,
  });
  for (const p of passages) {
    const vector = embedding
      ? { embedding, profile: profile(k) }
      : await embedDocument(k, [card.title, ...p.path, p.text].join('\n'));
    await db.insert(kbChunks).values({
      id: p.id,
      sourceId: p.sourceId,
      parser: 1,
      ordinal: p.ordinal,
      passage: p,
      ...vector,
    });
  }
  return passages;
}
