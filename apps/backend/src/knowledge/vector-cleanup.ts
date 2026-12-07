import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';

export async function lockKnowledgeMutation(db: Pick<Database, 'execute'>) {
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('parenting-knowledge-mutations'))`,
  );
}

// T04 旧库可能还没有 0006；不隐式迁移，也不吞掉已存在表的清理错误。
export async function purgeSourceVectors(
  db: Pick<Database, 'execute'>,
  sourceId: string,
) {
  const table = await db.execute(
    sql`SELECT to_regclass('public.knowledge_chunk_vectors') IS NOT NULL AS present`,
  );
  if (table.rows[0]?.present !== true) return 0;
  const result = await db.execute(sql`
    WITH RECURSIVE affected(source_id, version) AS (
      SELECT source_id, version FROM public.knowledge_document_versions
      WHERE source_id = ${sourceId}
      UNION
      SELECT v.source_id, v.version
      FROM public.knowledge_document_versions v
      JOIN affected a ON v.metadata->'dependencies' @>
        jsonb_build_array(jsonb_build_object('sourceId', a.source_id, 'version', a.version))
    )
    DELETE FROM public.knowledge_chunk_vectors vector
    USING affected a
    WHERE vector.source_id = a.source_id AND vector.source_version = a.version
    RETURNING vector.chunk_id
  `);
  return result.rowCount ?? 0;
}
