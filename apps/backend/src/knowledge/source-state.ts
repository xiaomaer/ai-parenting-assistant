import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import {
  knowledgeDocuments as documents,
  knowledgeDocumentVersions as versions,
} from '../db/schema.js';
import {
  filterKnowledgeSources,
  type KnowledgePurpose,
  type KnowledgeProviders,
} from './usage-policy.js';

export async function readKnowledgeState(
  db: Pick<Database, 'select'>,
  purposes: readonly KnowledgePurpose[],
  sourceIds?: readonly string[],
  providers?: KnowledgeProviders,
) {
  const related =
    sourceIds &&
    (sourceIds.length
      ? sql`${versions.sourceId} IN (
    WITH RECURSIVE related(source_id) AS (
      SELECT source_id FROM knowledge_documents WHERE source_id IN (${sql.join(
        sourceIds.map((id) => sql`${id}`),
        sql`,`,
      )})
      UNION
      SELECT dependency->>'sourceId' FROM related r
      JOIN knowledge_documents d ON d.source_id = r.source_id
      JOIN knowledge_document_versions v ON v.source_id = d.source_id AND v.version = d.current_version
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(v.metadata->'dependencies', '[]'::jsonb)) dependency
    ) SELECT source_id FROM related
  )`
      : sql`false`);
  const sources = await db
    .select({
      sourceId: versions.sourceId,
      version: versions.version,
      hash: versions.hash,
      metadata: versions.metadata,
    })
    .from(documents)
    .innerJoin(
      versions,
      and(
        eq(documents.sourceId, versions.sourceId),
        eq(documents.currentVersion, versions.version),
      ),
    )
    .where(
      and(
        eq(documents.status, 'active'),
        isNull(versions.purgedAt),
        isNotNull(versions.originalText),
        related,
      ),
    );
  return filterKnowledgeSources(sources, purposes, providers);
}
