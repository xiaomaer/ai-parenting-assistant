import { and, eq, gte, inArray, lte, not, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import {
  knowledgeChunks as chunks,
  knowledgeChunkVectors as vectors,
  knowledgeVectorProfiles as profiles,
  knowledgeDocumentVersions as versions,
} from '../db/schema.js';
import { prepareKnowledgeChunks } from './chunks.js';
import {
  embeddingProfileKey,
  knowledgeEmbeddingProfile,
  parseEmbeddingProfile,
  parseEmbeddingVector,
} from './embedding-profile.js';
import { KnowledgeError } from './errors.js';
import { manifestHash, parseManifest } from './manifest.js';
import { readKnowledgeState } from './source-state.js';
import { generationPurposes, type KnowledgePurpose } from './usage-policy.js';
import { lockKnowledgeMutation } from './vector-cleanup.js';

type Store = Pick<Database, 'select'>;
const idsSchema = z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(20);
const ageSchema = z.number().int().min(0).max(83).nullable();

async function available(
  store: Store,
  age: number | null,
  purposes: readonly KnowledgePurpose[],
) {
  const sources = await readKnowledgeState(store, purposes);
  return and(
    sources.length
      ? or(
          ...sources.map((source) =>
            and(
              eq(chunks.sourceId, source.sourceId),
              eq(chunks.sourceVersion, source.version),
              eq(chunks.sourceHash, source.hash),
            ),
          ),
        )
      : sql`false`,
    age === null
      ? and(eq(chunks.minMonths, 0), eq(chunks.maxMonths, 72))
      : and(lte(chunks.minMonths, age), gte(chunks.maxMonths, age)),
  );
}

export async function validateKnowledgeCitations(
  store: Store,
  requested: unknown,
  offered: unknown,
  ageMonths: unknown,
  purposes: readonly KnowledgePurpose[] = generationPurposes,
) {
  const input = z
    .object({ requested: idsSchema, offered: idsSchema, age: ageSchema })
    .safeParse({ requested, offered, age: ageMonths });
  if (!input.success)
    throw new KnowledgeError('INVALID_CITATIONS', '依据身份或月龄无效');
  const ids = [...new Set(input.data.requested)];
  if (!ids.length || ids.some((id) => !input.data.offered.includes(id)))
    throw new KnowledgeError('CITATION_UNAVAILABLE', '缺少本轮提供的有效依据');
  const candidates = await store
    .select({
      chunk: chunks.chunk,
      minMonths: chunks.minMonths,
      maxMonths: chunks.maxMonths,
    })
    .from(chunks)
    .where(inArray(chunks.id, ids));
  const sources = await readKnowledgeState(
    store,
    purposes,
    candidates.map((row) => row.chunk.sourceId),
  );
  const rows = candidates.filter((row) => {
    const age = input.data.age;
    return (
      (age === null
        ? row.minMonths === 0 && row.maxMonths === 72
        : row.minMonths <= age && row.maxMonths >= age) &&
      sources.some(
        (source) =>
          source.sourceId === row.chunk.sourceId &&
          source.version === row.chunk.version &&
          source.hash === row.chunk.sourceHash,
      )
    );
  });
  const byId = new Map(rows.map((row) => [row.chunk.id, row.chunk]));
  if (ids.some((id) => !byId.has(id)))
    throw new KnowledgeError('CITATION_UNAVAILABLE', '依据不再有效或不适用');
  return ids.map((id) => byId.get(id)!);
}

export function createVectorRepository(db: Database) {
  const key = embeddingProfileKey(knowledgeEmbeddingProfile);
  return {
    async source(sourceId: string, expectedHash: string) {
      return db.transaction(
        async (tx) => {
          const source = (
            await readKnowledgeState(
              tx,
              ['localRetrieval', 'remoteEmbedding'],
              [sourceId],
            )
          ).find((item) => item.sourceId === sourceId);
          if (!source)
            throw new KnowledgeError('SOURCE_UNAVAILABLE', '来源不可用于索引');
          if (source.hash !== expectedHash)
            throw new KnowledgeError(
              'SOURCE_VERSION_CHANGED',
              '来源批准版本已变化',
            );
          const [row] = await tx
            .select()
            .from(versions)
            .where(
              and(
                eq(versions.sourceId, sourceId),
                eq(versions.version, source.version),
              ),
            );
          return parseManifest({
            ...row!.metadata,
            originalText: row!.originalText,
            chineseText: row!.chineseText,
          });
        },
        { isolationLevel: 'repeatable read' },
      );
    },
    async indexed(ids: readonly string[]) {
      if (!ids.length) return false;
      const rows = await db
        .select({ id: chunks.id })
        .from(chunks)
        .innerJoin(
          vectors,
          and(eq(chunks.id, vectors.chunkId), eq(vectors.profileKey, key)),
        )
        .where(inArray(chunks.id, [...ids]));
      return rows.length === ids.length;
    },
    async index(
      sourceId: string,
      expectedHash: string,
      input: unknown,
      embeddings: unknown,
    ) {
      const profile = parseEmbeddingProfile(input);
      return db.transaction(
        async (tx) => {
          await lockKnowledgeMutation(tx);
          const source = (
            await readKnowledgeState(
              tx,
              ['localRetrieval', 'remoteEmbedding'],
              [sourceId],
            )
          ).find((item) => item.sourceId === sourceId);
          if (!source)
            throw new KnowledgeError('SOURCE_UNAVAILABLE', '来源不可用于索引');
          if (source.hash !== expectedHash)
            throw new KnowledgeError(
              'SOURCE_VERSION_CHANGED',
              '来源批准版本已变化',
            );
          const [row] = await tx
            .select()
            .from(versions)
            .where(
              and(
                eq(versions.sourceId, sourceId),
                eq(versions.version, source.version),
              ),
            );
          const manifest = parseManifest({
            ...row!.metadata,
            originalText: row!.originalText,
            chineseText: row!.chineseText,
          });
          if (manifestHash(manifest) !== expectedHash)
            throw new KnowledgeError(
              'SOURCE_VERSION_CHANGED',
              '来源身份不一致',
            );
          const prepared = prepareKnowledgeChunks(manifest);
          const batch = z
            .array(z.unknown())
            .length(prepared.length)
            .safeParse(embeddings);
          if (
            !prepared.length ||
            !batch.success ||
            prepared.some((chunk) => !chunk.age)
          )
            throw new KnowledgeError(
              'INVALID_EMBEDDING_BATCH',
              '向量数量或适龄记录不完整',
            );
          const rows = prepared.map((chunk, index) => ({
            profileKey: key,
            chunkId: chunk.id,
            sourceId,
            sourceVersion: source.version,
            sourceHash: source.hash,
            dimensions: profile.dimensions,
            embedding: parseEmbeddingVector(batch.data[index], profile),
          }));
          await tx
            .insert(profiles)
            .values({ key, dimensions: profile.dimensions, profile })
            .onConflictDoNothing();
          await tx
            .insert(chunks)
            .values(
              prepared.map((chunk) => ({
                id: chunk.id,
                sourceId,
                sourceVersion: source.version,
                sourceHash: source.hash,
                minMonths: chunk.age!.minMonths,
                maxMonths: chunk.age!.maxMonths,
                chunk,
              })),
            )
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
                  prepared.map((chunk) => chunk.id),
                ),
              ),
            );
          for (const value of rows) {
            const previous = stored.find(
              (item) => item.chunkId === value.chunkId,
            );
            if (
              !previous ||
              previous.embedding.some(
                (number, index) =>
                  Math.fround(number) !== value.embedding[index],
              )
            )
              throw new KnowledgeError(
                'VECTOR_CONFLICT',
                '当前片段已存在不同向量',
              );
          }
          return {
            profileKey: key,
            chunkIds: prepared.map((chunk) => chunk.id),
          };
        },
        { isolationLevel: 'read committed' },
      );
    },
    async search(
      input: unknown,
      embedding: unknown,
      ageMonths: unknown,
      limit = 20,
      purposes: readonly KnowledgePurpose[] = generationPurposes,
    ) {
      const profile = parseEmbeddingProfile(input);
      const vector = parseEmbeddingVector(embedding, profile);
      const options = z
        .object({ age: ageSchema, limit: z.number().int().min(1).max(20) })
        .safeParse({ age: ageMonths, limit });
      if (!options.success)
        throw new KnowledgeError('INVALID_SEARCH', '检索年龄或数量无效');
      return db.transaction(
        async (tx) => {
          const distance =
            sql<number>`${vectors.embedding} <=> ${JSON.stringify(vector)}::vector`.mapWith(
              Number,
            );
          const matches = await tx
            .select({ chunk: chunks.chunk, distance })
            .from(chunks)
            .innerJoin(
              vectors,
              and(
                eq(chunks.id, vectors.chunkId),
                eq(chunks.sourceId, vectors.sourceId),
                eq(chunks.sourceVersion, vectors.sourceVersion),
                eq(chunks.sourceHash, vectors.sourceHash),
                eq(vectors.profileKey, key),
              ),
            )
            .where(await available(tx, options.data.age, purposes))
            .orderBy(distance, chunks.id)
            .limit(options.data.limit);
          return matches;
        },
        { isolationLevel: 'repeatable read' },
      );
    },
    async citations(
      requested: unknown,
      offered: unknown,
      age: unknown,
      purposes: readonly KnowledgePurpose[] = generationPurposes,
    ) {
      return db.transaction(
        (tx) =>
          validateKnowledgeCitations(tx, requested, offered, age, purposes),
        { isolationLevel: 'repeatable read' },
      );
    },
    async commitWithCitations<T>(
      requested: unknown,
      offered: unknown,
      age: unknown,
      commit: (
        tx: Parameters<Parameters<Database['transaction']>[0]>[0],
      ) => Promise<T>,
      purposes: readonly KnowledgePurpose[] = generationPurposes,
    ) {
      return db.transaction(
        async (tx) => {
          await lockKnowledgeMutation(tx);
          await validateKnowledgeCitations(
            tx,
            requested,
            offered,
            age,
            purposes,
          );
          return commit(tx);
        },
        { isolationLevel: 'read committed' },
      );
    },
    async reconcile() {
      return db.transaction(
        async (tx) => {
          await lockKnowledgeMutation(tx);
          const sources = await readKnowledgeState(tx, [
            'localRetrieval',
            'remoteEmbedding',
          ]);
          const valid = sources.length
            ? or(
                ...sources.map((source) =>
                  and(
                    eq(chunks.sourceId, source.sourceId),
                    eq(chunks.sourceVersion, source.version),
                    eq(chunks.sourceHash, source.hash),
                  ),
                ),
              )
            : sql`false`;
          const invalid = await tx
            .select({ id: chunks.id })
            .from(chunks)
            .where(not(valid!));
          const removed = await tx
            .delete(vectors)
            .where(
              or(
                invalid.length
                  ? inArray(
                      vectors.chunkId,
                      invalid.map((row) => row.id),
                    )
                  : sql`false`,
                sql`NOT EXISTS (SELECT 1 FROM ${chunks} WHERE ${chunks.id} = ${vectors.chunkId})`,
              ),
            )
            .returning({ id: vectors.chunkId });
          if (invalid.length)
            await tx.delete(chunks).where(
              inArray(
                chunks.id,
                invalid.map((row) => row.id),
              ),
            );
          const [remaining] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(vectors);
          return {
            deletedVectors: removed.length,
            retainedVectors: remaining!.count,
          };
        },
        { isolationLevel: 'read committed' },
      );
    },
  };
}
