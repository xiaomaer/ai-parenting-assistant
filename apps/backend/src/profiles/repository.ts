import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { profiles } from '../db/schema.js';

const fields = {
  id: profiles.id,
  displayName: profiles.displayName,
  createdAt: profiles.createdAt,
};

export function profileRepository(db: Database) {
  return {
    hasAge: async (ownerId: string, id: string) =>
      !!(
        await db
          .select({ age: profiles.age })
          .from(profiles)
          .where(and(eq(profiles.ownerId, ownerId), eq(profiles.id, id)))
      )[0]?.age,
    list: (ownerId: string) =>
      db
        .select(fields)
        .from(profiles)
        .where(eq(profiles.ownerId, ownerId))
        .orderBy(asc(profiles.createdAt), asc(profiles.id)),
    get: async (ownerId: string, id: string) =>
      (
        await db
          .select(fields)
          .from(profiles)
          .where(and(eq(profiles.ownerId, ownerId), eq(profiles.id, id)))
      )[0],
    create: async (ownerId: string, displayName: string) =>
      (
        await db
          .insert(profiles)
          .values({ id: randomUUID(), ownerId, displayName })
          .returning(fields)
      )[0]!,
    update: async (ownerId: string, id: string, displayName: string) =>
      (
        await db
          .update(profiles)
          .set({ displayName, version: sql`${profiles.version} + 1` })
          .where(
            and(
              eq(profiles.ownerId, ownerId),
              eq(profiles.id, id),
              isNull(profiles.age),
            ),
          )
          .returning(fields)
      )[0],
  };
}
