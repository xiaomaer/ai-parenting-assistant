import type {
  KnowledgePreflight,
  KnowledgeReadiness,
  KnowledgeSourceSummary,
} from '@parenting/contracts';
import { and, desc, eq, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Database } from '../../db/client.js';
import {
  knowledgeDocuments as documents,
  knowledgeDocumentVersions as versions,
} from '../../db/schema.js';
import { prepareKnowledgeChunks } from '../chunks.js';
import type { KnowledgeServices } from '../clients.js';
import { chunkingVersion } from '../embedding-profile.js';
import { completeShortCard } from '../excerpts.js';
import {
  knowledgeManifestSchema,
  manifestHash,
  type KnowledgeManifest,
} from '../manifest.js';
import { readKnowledgeState } from '../source-state.js';
import { splitKnowledgeText } from '../text-segments.js';
import {
  filterKnowledgeSources,
  requiredKnowledgePurposes,
} from '../usage-policy.js';
import { createVectorRepository } from '../vector-repository.js';

export const unavailableReadiness: KnowledgeReadiness = {
  eligible: false,
  indexed: false,
  completeCard: false,
  purposes: false,
  reasons: ['来源已撤下、正文已清除或清单无法核验'],
};

export async function inspectReadiness(
  db: Database,
  manifest: KnowledgeManifest,
  active: boolean,
  rerank: boolean,
  candidate = false,
  services?: KnowledgeServices | null,
): Promise<KnowledgeReadiness> {
  const chunks = prepareKnowledgeChunks(manifest);
  const completeCard =
    chunks.length === 1 && completeShortCard(manifest, chunks[0]!);
  const required = requiredKnowledgePurposes(rerank);
  const existing = await readKnowledgeState(
    db,
    required,
    undefined,
    services?.providers,
  );
  const identity = {
    sourceId: manifest.sourceId,
    version: manifest.version,
    hash: manifestHash(manifest),
    metadata: manifest,
  };
  const inputs = candidate
    ? [...existing.filter((s) => s.sourceId !== manifest.sourceId), identity]
    : existing;
  const purposes = filterKnowledgeSources(
    inputs,
    required,
    services?.providers,
  ).some((s) => s.sourceId === identity.sourceId && s.hash === identity.hash);
  const indexed = await createVectorRepository(
    db,
    services?.profile,
    services?.providers,
  ).indexed(chunks.map((chunk) => chunk.id));
  const reasons = [
    !active && '来源不是当前有效版本',
    !purposes && '用途、片段复核或完整依赖条件不满足',
    !indexed && '当前版本与配置尚无完整索引',
    !completeCard && '不满足 800 码点以内且唯一完整片段的短卡条件',
  ].filter((reason): reason is string => !!reason);
  if (!candidate && active && indexed && completeCard && purposes) {
    try {
      const ids = chunks.map((chunk) => chunk.id);
      await createVectorRepository(
        db,
        services?.profile,
        services?.providers,
      ).citations(ids, ids, chunks[0]!.age!.minMonths, required);
    } catch {
      reasons.push('持久片段或索引身份无法核验');
    }
  }
  return {
    eligible: !reasons.length,
    indexed,
    completeCard,
    purposes,
    reasons,
  };
}

export async function preflight(
  db: Database,
  input: unknown,
  rerank: boolean,
  chunkAges?: { minMonths: number; maxMonths: number }[],
  services?: KnowledgeServices | null,
): Promise<KnowledgePreflight> {
  let prepared = input;
  if (
    chunkAges &&
    input &&
    typeof input === 'object' &&
    !Array.isArray(input)
  ) {
    const value = input as Record<string, unknown>;
    const text = value.chineseText ?? value.originalText;
    if (
      typeof text === 'string' &&
      value.retrievalPolicy &&
      typeof value.retrievalPolicy === 'object'
    ) {
      const texts = splitKnowledgeText(text);
      prepared = {
        ...value,
        retrievalPolicy: {
          ...value.retrievalPolicy,
          chunkingVersion,
          chunks: texts.map((part, ordinal) => ({
            ordinal,
            textHash: createHash('sha256').update(part).digest('hex'),
            age: chunkAges[ordinal],
          })),
        },
      };
    }
  }
  const result = knowledgeManifestSchema.safeParse(prepared);
  if (!result.success)
    return {
      valid: false,
      manifest: null,
      hash: null,
      expectedRevision: 0,
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join('.') || 'manifest',
        code: issue.code,
        message: /[\u3400-\u9fff]/u.test(issue.message)
          ? issue.message
          : '请检查该字段的必填、格式、长度或允许值',
      })),
      warnings: [],
      changes: [],
      chunks: [],
      readiness: null,
    };
  const manifest = result.data;
  const [document] = await db
    .select()
    .from(documents)
    .where(eq(documents.sourceId, manifest.sourceId));
  const [current] = document?.currentVersion
    ? await db
        .select()
        .from(versions)
        .where(
          and(
            eq(versions.sourceId, manifest.sourceId),
            eq(versions.version, document.currentVersion),
          ),
        )
    : [];
  const hash = manifestHash(manifest);
  const readiness = await inspectReadiness(
    db,
    manifest,
    true,
    rerank,
    true,
    services,
  );
  return {
    valid: true,
    manifest,
    hash,
    expectedRevision: document?.revision ?? 0,
    issues: [],
    warnings: [
      ...readiness.reasons,
      ...(document
        ? [
            '导入新版本将立即切换当前版本，索引完成前可能暂不可问答；依赖与历史引用可能失效。',
          ]
        : []),
    ],
    changes: current
      ? Object.keys(manifest).filter(
          (key) =>
            !isDeepStrictEqual(
              (manifest as unknown as Record<string, unknown>)[key],
              (
                {
                  ...current.metadata,
                  originalText: current.originalText,
                  chineseText: current.chineseText,
                } as Record<string, unknown>
              )[key],
            ),
        )
      : ['首次导入'],
    chunks: prepareKnowledgeChunks(manifest).map(
      ({ ordinal, text, textHash, age }) => ({ ordinal, text, textHash, age }),
    ),
    readiness,
  };
}

export async function sourceDetail(
  db: Database,
  sourceId: string,
  rerank: boolean,
  services?: KnowledgeServices | null,
) {
  const [document] = await db
    .select()
    .from(documents)
    .where(eq(documents.sourceId, sourceId));
  if (!document) return null;
  const history = await db
    .select()
    .from(versions)
    .where(eq(versions.sourceId, sourceId))
    .orderBy(desc(versions.importedAt), desc(versions.version));
  const current =
    history.find((row) => row.version === document.currentVersion) ??
    history[0];
  const parsed = knowledgeManifestSchema.safeParse(
    current && {
      ...current.metadata,
      originalText: current.originalText,
      chineseText: current.chineseText,
    },
  );
  const manifest = parsed.success ? parsed.data : null;
  const source: KnowledgeSourceSummary = {
    sourceId,
    title: current?.metadata.title ?? sourceId,
    organization: current?.metadata.organization ?? '',
    status: document.status,
    currentVersion: document.currentVersion,
    revision: document.revision,
    hash: current?.hash ?? null,
    age: current?.metadata.age ?? null,
    topics: current?.metadata.topics ?? [],
    readiness: manifest
      ? await inspectReadiness(
          db,
          manifest,
          document.status === 'active',
          rerank,
          false,
          services,
        )
      : unavailableReadiness,
  };
  const dependencies = await db.execute<{
    source_id: string;
  }>(sql`WITH RECURSIVE dependents(source_id) AS (
    SELECT d.source_id FROM knowledge_documents d JOIN knowledge_document_versions v ON d.source_id=v.source_id AND d.current_version=v.version
    WHERE v.metadata->'dependencies' @> ${JSON.stringify([{ sourceId }])}::jsonb
    UNION SELECT d.source_id FROM knowledge_documents d JOIN knowledge_document_versions v ON d.source_id=v.source_id AND d.current_version=v.version
    JOIN dependents r ON v.metadata->'dependencies' @> jsonb_build_array(jsonb_build_object('sourceId',r.source_id))
  ) SELECT source_id FROM dependents`);
  return {
    source,
    manifest,
    versions: history.map((row) => ({
      version: row.version,
      hash: row.hash,
      importedAt: row.importedAt.toISOString(),
      purged: !!row.purgedAt,
    })),
    dependents: dependencies.rows.map((row) => row.source_id),
  };
}

export async function sourceList(
  db: Database,
  search: string,
  offset: number,
  rerank: boolean,
  filter = 'all',
  topic = '',
  months: number | undefined = undefined,
  services?: KnowledgeServices | null,
) {
  const candidates = await db
    .select({ sourceId: documents.sourceId })
    .from(documents)
    .where(
      search
        ? sql`${documents.sourceId} ILIKE ${'%' + search + '%'} OR EXISTS (SELECT 1 FROM knowledge_document_versions v WHERE v.source_id=${documents.sourceId} AND v.metadata->>'title' ILIKE ${'%' + search + '%'})`
        : undefined,
    )
    .orderBy(documents.sourceId);
  const matches: KnowledgeSourceSummary[] = [];
  for (
    let index = 0;
    index < candidates.length && matches.length < offset + 21;
    index += 20
  ) {
    const batch = await Promise.all(
      candidates
        .slice(index, index + 20)
        .map((row) => sourceDetail(db, row.sourceId, rerank, services)),
    );
    for (const detail of batch) {
      if (!detail) continue;
      const row = detail.source;
      if (
        (filter === 'ready' && !row.readiness.eligible) ||
        (filter === 'blocked' && row.readiness.eligible) ||
        (filter === 'withdrawn' && row.status !== 'withdrawn')
      )
        continue;
      if (topic && !row.topics.some((value) => value.includes(topic))) continue;
      if (
        months !== undefined &&
        (!row.age || months < row.age.minMonths || months > row.age.maxMonths)
      )
        continue;
      matches.push(row);
    }
  }
  return {
    items: matches.slice(offset, offset + 20),
    hasMore: matches.length > offset + 20,
    nextOffset: offset + 20,
  };
}
