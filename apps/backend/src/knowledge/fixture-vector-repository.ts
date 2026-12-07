import { and, eq, inArray, not, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import {
  knowledgeChunkVectors as vectors,
  knowledgeVectorProfiles as profiles,
} from '../db/schema.js';
import { prepareKnowledgeChunks } from './chunks.js';
import { resolveKnowledgeCitations } from './citations.js';
import {
  embeddingProfileKey,
  parseEmbeddingProfile,
  parseEmbeddingVector,
} from './embedding-profile.js';
import { KnowledgeError } from './errors.js';
import {
  manifestHash,
  parseManifest,
  type KnowledgeManifest,
} from './manifest.js';
import { readActiveKnowledge } from './repository.js';
import { usableKnowledgeChunks } from './usage-policy.js';
import { lockKnowledgeMutation } from './vector-cleanup.js';

async function assertFixtureDatabase(db: Pick<Database, 'execute'>) {
  const result = await db.execute(sql`SELECT current_database() AS name`);
  if (!/^parenting_t05_[a-f0-9]{32}_test$/.test(String(result.rows[0]?.name)))
    throw new KnowledgeError(
      'FIXTURE_DATABASE_REQUIRED',
      '此入口仅允许随机 T05 隔离测试库',
    );
}

function fixtureProfile(input: unknown) {
  const profile = parseEmbeddingProfile(input);
  if (profile.provider !== 'fixture')
    throw new KnowledgeError(
      'FIXTURE_PROFILE_REQUIRED',
      '此入口只允许虚构向量配置',
    );
  return profile;
}

function isFixtureSource(manifest: KnowledgeManifest) {
  return (
    manifest.sourceId.startsWith('T05-FIXTURE-') &&
    new URL(manifest.url).hostname === 'example.invalid'
  );
}

async function currentManifests(db: Pick<Database, 'select'>) {
  return (await readActiveKnowledge(db)).map((row) =>
    parseManifest({
      ...row.metadata,
      originalText: row.originalText,
      chineseText: row.chineseText,
    }),
  );
}

export function createFixtureVectorRepository(db: Database) {
  return {
    async index(
      sourceId: string,
      expectedSourceHash: string,
      input: unknown,
      embeddings: unknown,
    ) {
      return db.transaction(
        async (tx) => {
          await assertFixtureDatabase(tx);
          await lockKnowledgeMutation(tx);
          const profile = fixtureProfile(input);
          const manifests = await currentManifests(tx);
          const manifest = manifests.find((item) => item.sourceId === sourceId);
          if (!manifest)
            throw new KnowledgeError(
              'SOURCE_UNAVAILABLE',
              '来源不在当前有效资料范围内',
            );
          if (!isFixtureSource(manifest))
            throw new KnowledgeError(
              'FIXTURE_SOURCE_REQUIRED',
              '此入口只允许明确标记的虚构来源',
            );
          if (manifestHash(manifest) !== expectedSourceHash)
            throw new KnowledgeError(
              'SOURCE_VERSION_CHANGED',
              '来源版本或批准内容已变化',
            );
          const chunks = prepareKnowledgeChunks(manifest);
          if (
            usableKnowledgeChunks(manifests, 'localRetrieval').filter(
              (chunk) => chunk.sourceId === sourceId,
            ).length !== chunks.length
          )
            throw new KnowledgeError(
              'KNOWLEDGE_USE_NOT_ALLOWED',
              '来源未获本地检索用途及精确年龄批准',
            );
          const batch = z
            .array(z.unknown())
            .length(chunks.length)
            .safeParse(embeddings);
          if (!batch.success)
            throw new KnowledgeError(
              'INVALID_EMBEDDING_BATCH',
              '向量数量与当前片段不一致',
            );
          const key = embeddingProfileKey(profile);
          const rows = chunks.map((chunk, index) => ({
            profileKey: key,
            chunkId: chunk.id,
            sourceId: chunk.sourceId,
            sourceVersion: chunk.version,
            sourceHash: chunk.sourceHash,
            dimensions: profile.dimensions,
            embedding: parseEmbeddingVector(batch.data[index], profile),
          }));
          await tx
            .insert(profiles)
            .values({ key, dimensions: profile.dimensions, profile })
            .onConflictDoNothing();
          await tx.insert(vectors).values(rows).onConflictDoNothing();
          const stored = await tx
            .select()
            .from(vectors)
            .where(
              and(
                eq(vectors.profileKey, key),
                inArray(
                  vectors.chunkId,
                  rows.map((row) => row.chunkId),
                ),
              ),
            );
          const byId = new Map(stored.map((row) => [row.chunkId, row]));
          for (const row of rows) {
            const existing = byId.get(row.chunkId);
            if (
              !existing ||
              existing.embedding.some(
                (value, index) => value !== row.embedding[index],
              )
            )
              throw new KnowledgeError(
                'VECTOR_CONFLICT',
                '同一片段及配置已存在不同向量',
              );
          }
          return { profileKey: key, chunkIds: chunks.map((chunk) => chunk.id) };
        },
        { isolationLevel: 'read committed' },
      );
    },
    async commitWithCitations<T>(
      requested: unknown,
      offered: unknown,
      ageMonths: unknown,
      commit: (
        tx: Parameters<Parameters<Database['transaction']>[0]>[0],
      ) => Promise<T>,
    ) {
      return db.transaction(
        async (tx) => {
          await assertFixtureDatabase(tx);
          await lockKnowledgeMutation(tx);
          const manifests = (await currentManifests(tx)).filter(
            isFixtureSource,
          );
          const citations = resolveKnowledgeCitations(
            requested,
            offered,
            manifests,
            ageMonths,
          );
          if (!citations.length)
            throw new KnowledgeError('KNOWLEDGE_REQUIRED', '缺少本次有效依据');
          return commit(tx);
        },
        { isolationLevel: 'read committed' },
      );
    },
    async reconcile() {
      return db.transaction(
        async (tx) => {
          await assertFixtureDatabase(tx);
          await lockKnowledgeMutation(tx);
          const manifests = (await currentManifests(tx)).filter(
            isFixtureSource,
          );
          const chunks = usableKnowledgeChunks(manifests, 'localRetrieval');
          const valid = or(
            ...chunks.map((chunk) =>
              and(
                eq(vectors.chunkId, chunk.id),
                eq(vectors.sourceId, chunk.sourceId),
                eq(vectors.sourceVersion, chunk.version),
                eq(vectors.sourceHash, chunk.sourceHash),
              ),
            ),
          );
          const deleted = await tx
            .delete(vectors)
            .where(valid ? not(valid) : undefined)
            .returning({ chunkId: vectors.chunkId });
          const [remaining] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(vectors);
          return {
            deletedVectors: deleted.length,
            retainedVectors: remaining!.count,
          };
        },
        { isolationLevel: 'read committed' },
      );
    },
    async search(
      input: unknown,
      embedding: unknown,
      ageMonths: unknown,
      limit = 5,
    ) {
      return db.transaction(
        async (tx) => {
          await assertFixtureDatabase(tx);
          const profile = fixtureProfile(input);
          const vector = parseEmbeddingVector(embedding, profile);
          const options = z
            .object({
              ageMonths: z.number().int().min(0).max(72).nullable(),
              limit: z.number().int().min(1).max(20),
            })
            .safeParse({ ageMonths, limit });
          if (!options.success)
            throw new KnowledgeError('INVALID_SEARCH', '检索年龄或数量无效');
          const age = options.data.ageMonths;
          const manifests = (await currentManifests(tx)).filter(
            isFixtureSource,
          );
          const chunks = usableKnowledgeChunks(
            manifests,
            'localRetrieval',
          ).filter((chunk) =>
            age === null
              ? chunk.age.minMonths === 0 && chunk.age.maxMonths === 72
              : age >= chunk.age.minMonths && age <= chunk.age.maxMonths,
          );
          if (!chunks.length) return [];
          const key = embeddingProfileKey(profile);
          const distance =
            sql<number>`${vectors.embedding} <=> ${JSON.stringify(vector)}::vector`.mapWith(
              Number,
            );
          const matches = await tx
            .select({ chunkId: vectors.chunkId, distance })
            .from(vectors)
            .where(
              and(
                eq(vectors.profileKey, key),
                or(
                  ...chunks.map((chunk) =>
                    and(
                      eq(vectors.chunkId, chunk.id),
                      eq(vectors.sourceId, chunk.sourceId),
                      eq(vectors.sourceVersion, chunk.version),
                      eq(vectors.sourceHash, chunk.sourceHash),
                    ),
                  ),
                ),
              ),
            )
            .orderBy(distance, vectors.chunkId)
            .limit(options.data.limit);
          const byId = new Map(chunks.map((chunk) => [chunk.id, chunk]));
          return matches.map((match) => ({
            chunk: byId.get(match.chunkId)!,
            distance: match.distance,
          }));
        },
        { isolationLevel: 'repeatable read' },
      );
    },
    async citations(requested: unknown, offered: unknown, ageMonths: unknown) {
      return db.transaction(
        async (tx) => {
          await assertFixtureDatabase(tx);
          const manifests = (await currentManifests(tx)).filter(
            isFixtureSource,
          );
          return resolveKnowledgeCitations(
            requested,
            offered,
            manifests,
            ageMonths,
          );
        },
        { isolationLevel: 'repeatable read' },
      );
    },
  };
}
