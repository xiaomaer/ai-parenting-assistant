import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';

export async function lockKnowledgeMutation(db: Pick<Database, 'execute'>) {
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('parenting-knowledge-mutations'))`,
  );
}

export async function purgeSourceVectors(
  db: Pick<Database, 'execute'>,
  sourceId: string,
) {
  const result = await db.execute(sql`
    WITH RECURSIVE affected(source_id, version) AS (
      SELECT source_id, version FROM public.knowledge_document_versions
      WHERE source_id = ${sourceId}
      UNION
      SELECT v.source_id, v.version
      FROM public.knowledge_document_versions v
      JOIN affected a ON v.metadata->'dependencies' @>
        jsonb_build_array(jsonb_build_object('sourceId', a.source_id, 'version', a.version))
    ), removed_vectors AS (
    DELETE FROM public.knowledge_chunk_vectors vector
    USING affected a
    WHERE vector.source_id = a.source_id AND vector.source_version = a.version
    RETURNING vector.chunk_id
    ), removed_chunks AS (
      DELETE FROM public.knowledge_chunks chunk USING affected a
      WHERE chunk.source_id = a.source_id AND chunk.source_version = a.version
      RETURNING chunk.id
    )
    SELECT count(*)::int AS deleted FROM removed_vectors
  `);
  return Number(result.rows[0]?.deleted ?? 0);
}
