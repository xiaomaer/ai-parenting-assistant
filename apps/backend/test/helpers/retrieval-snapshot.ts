import { sql } from 'drizzle-orm';
import type { Database } from '../../src/db/client.js';
import type { KnowledgeServices } from '../../src/knowledge/clients.js';
import { eligible, matches } from '../../src/knowledge/admin/evidence.js';
import { hash } from '../../src/knowledge/admin/common.js';

export async function snapshot(
  db: Database,
  k: KnowledgeServices,
  months: number,
  vector?: number[],
) {
  const rows = await db
    .select({
      id: sql<string>`id`,
      source: sql<string>`source_id`,
      version: sql<string>`version`,
      title: sql<string>`title`,
      ordinal: sql<number>`(passage->>'ordinal')::int`,
      body: sql<string>`body`,
      fingerprint: sql<string>`md5(row(digest,age,passage,embedding)::text)`,
      score: vector
        ? sql<number>`1-(embedding <=> ${JSON.stringify(vector)}::vector)`
        : sql<null>`null`,
    })
    .from(eligible(k))
    .where(matches(months))
    .orderBy(sql`id`);
  return rows.map(({ body, ...row }) => ({
    ...row,
    body,
    textHash: hash(body),
  }));
}

export function digest(rows: Awaited<ReturnType<typeof snapshot>>) {
  return hash(
    JSON.stringify(
      rows.map(({ id, source, version, title, fingerprint, textHash }) => [
        id,
        source,
        version,
        title,
        fingerprint,
        textHash,
      ]),
    ),
  );
}
