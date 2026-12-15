import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';

export function lockChildCreateOperation(
  tx: Pick<Database, 'execute'>,
  ownerId: string,
  operationId: string,
) {
  const key = `parenting-child-create:${ownerId}:${operationId}`;
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
}
