import { isDeepStrictEqual } from 'node:util';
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
import {
  filterKnowledgeSources,
  generationPurposes,
  type KnowledgePurpose,
  type KnowledgeProviders,
} from './usage-policy.js';
import { lockKnowledgeMutation } from './vector-cleanup.js';

type Store = Pick<Database, 'select'>;
const idsSchema = z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(20);
const ageSchema = z.number().int().min(0).max(83).nullable();

async function approvedChunkRows(
  store: Store,
  purposes: readonly KnowledgePurpose[],
  sourceIds?: readonly string[],
  providers?: KnowledgeProviders,
) {
  const sources = await readKnowledgeState(
    store,
    purposes,
    sourceIds,
    providers,
  );
  const approved = new Map<string, typeof chunks.$inferSelect>();
  if (!sources.length) return approved;
  const rows = await store
    .select()
    .from(versions)
    .where(
      or(
        ...sources.map((source) =>
          and(
            eq(versions.sourceId, source.sourceId),
            eq(versions.version, source.version),
            eq(versions.hash, source.hash),
          ),
        ),
      ),
    );
  const validated = rows.flatMap((row) => {
    try {
      const manifest = parseManifest({
        ...row.metadata,
        originalText: row.originalText,
        chineseText: row.chineseText,
      });
      if (
        manifest.sourceId !== row.sourceId ||
        manifest.version !== row.version ||
        manifestHash(manifest) !== row.hash
      )
        return [];
      return [{ ...row, manifest }];
    } catch (error) {
      if (error instanceof KnowledgeError && error.code === 'INVALID_MANIFEST')
        return [];
      throw error;
    }
  });
  // 正文或批准绑定损坏的支撑来源同样不能继续授权其承载资料。
  for (const source of filterKnowledgeSources(validated, purposes, providers)) {
    for (const chunk of prepareKnowledgeChunks(source.manifest)) {
      if (chunk.age)
        approved.set(chunk.id, {
          id: chunk.id,
          sourceId: chunk.sourceId,
          sourceVersion: chunk.version,
          sourceHash: chunk.sourceHash,
          minMonths: chunk.age.minMonths,
          maxMonths: chunk.age.maxMonths,
          chunk,
        });
    }
  }
  return approved;
}

function approvedChunkCondition(
  approved: Map<string, typeof chunks.$inferSelect>,
) {
  // 单个JSON参数同时比较表字段与完整payload；缺失ID必须明确为false。
  return sql`COALESCE(
    (${JSON.stringify(Object.fromEntries(approved))}::jsonb -> ${chunks.id}) =
    jsonb_build_object(
      'id', ${chunks.id}, 'sourceId', ${chunks.sourceId},
      'sourceVersion', ${chunks.sourceVersion}, 'sourceHash', ${chunks.sourceHash},
      'minMonths', ${chunks.minMonths}, 'maxMonths', ${chunks.maxMonths},
      'chunk', ${chunks.chunk}
    ), false
  )`;
}

async function available(
  store: Store,
  age: number | null,
  purposes: readonly KnowledgePurpose[],
  providers?: KnowledgeProviders,
) {
  return and(
    approvedChunkCondition(
      await approvedChunkRows(store, purposes, undefined, providers),
    ),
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
  providers?: KnowledgeProviders,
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
    .select()
    .from(chunks)
    .where(inArray(chunks.id, ids));
  const approved = await approvedChunkRows(
    store,
    purposes,
    candidates.map((row) => row.sourceId),
    providers,
  );
  const rows = candidates.filter((row) => {
    const age = input.data.age;
    return (
      (age === null
        ? row.minMonths === 0 && row.maxMonths === 72
        : row.minMonths <= age && row.maxMonths >= age) &&
      isDeepStrictEqual(approved.get(row.id), row)
    );
  });
  const byId = new Map(rows.map((row) => [row.chunk.id, row.chunk]));
  if (ids.some((id) => !byId.has(id)))
    throw new KnowledgeError('CITATION_UNAVAILABLE', '依据不再有效或不适用');
  return ids.map((id) => byId.get(id)!);
}

export function createVectorRepository(
  db: Database,
  currentProfile = knowledgeEmbeddingProfile,
  providers?: KnowledgeProviders,
) {
  const key = embeddingProfileKey(currentProfile);
  const compatibleProfile = sql`EXISTS (
    SELECT 1 FROM ${profiles} WHERE ${profiles.key} = ${key}
    AND ${profiles.dimensions} = ${currentProfile.dimensions}
    AND ${profiles.profile} = ${JSON.stringify(currentProfile)}::jsonb
  )`;
  return {
    async source(sourceId: string, expectedHash: string) {
      return db.transaction(
        async (tx) => {
          const source = (
            await readKnowledgeState(
              tx,
              ['localRetrieval', 'remoteEmbedding'],
              [sourceId],
              providers,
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
      guard?: (
        tx: Pick<Database, 'select' | 'insert' | 'update'>,
      ) => Promise<void>,
    ) {
      const profile = parseEmbeddingProfile(input);
      if (embeddingProfileKey(profile) !== key)
        throw new KnowledgeError(
          'INVALID_EMBEDDING_PROFILE',
          '当前向量配置不匹配',
        );
      return db.transaction(
        async (tx) => {
          await lockKnowledgeMutation(tx);
          await guard?.(tx);
          const source = (
            await readKnowledgeState(
              tx,
              ['localRetrieval', 'remoteEmbedding'],
              [sourceId],
              providers,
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
      if (embeddingProfileKey(profile) !== key)
        throw new KnowledgeError(
          'INVALID_EMBEDDING_PROFILE',
          '当前向量配置不匹配',
        );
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
            .where(
              and(
                compatibleProfile,
                eq(vectors.dimensions, profile.dimensions),
                await available(tx, options.data.age, purposes, providers),
              ),
            )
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
          validateKnowledgeCitations(
            tx,
            requested,
            offered,
            age,
            purposes,
            providers,
          ),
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
            providers,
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
          const valid = approvedChunkCondition(
            await approvedChunkRows(
              tx,
              ['localRetrieval', 'remoteEmbedding'],
              undefined,
              providers,
            ),
          );
          const removed = await tx
            .delete(vectors)
            .where(
              not(
                and(
                  eq(vectors.profileKey, key),
                  eq(vectors.dimensions, currentProfile.dimensions),
                  compatibleProfile,
                  sql`EXISTS (
                    SELECT 1 FROM ${chunks}
                    WHERE ${chunks.id} = ${vectors.chunkId}
                    AND ${chunks.sourceId} = ${vectors.sourceId}
                    AND ${chunks.sourceVersion} = ${vectors.sourceVersion}
                    AND ${chunks.sourceHash} = ${vectors.sourceHash}
                    AND ${valid}
                  )`,
                )!,
              ),
            )
            .returning({ id: vectors.chunkId });
          await tx.delete(chunks).where(not(valid));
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
