import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';

export async function lockKnowledgeMutation(db: Pick<Database, 'execute'>) {
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('parenting-knowledge-mutations'))`,
  );
}
