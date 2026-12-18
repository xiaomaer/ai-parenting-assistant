import { and, eq } from 'drizzle-orm';
import type {
  CategoryId,
  DiscoveryItem,
  DiscoverQuery,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { categoryFollows } from '../db/schema.js';
import { liveFrom, liveSource } from '../knowledge/admin/evidence.js';
import { sql } from 'drizzle-orm';

export function followRepository(db: Database) {
  return {
    async list(ownerId: string) {
      const rows = await db
        .select({ category: categoryFollows.category })
        .from(categoryFollows)
        .where(eq(categoryFollows.ownerId, ownerId));
      return rows.map(({ category }) => category);
    },
    async set(ownerId: string, category: CategoryId, followed: boolean) {
      if (followed) {
        await db
          .insert(categoryFollows)
          .values({ ownerId, category })
          .onConflictDoNothing();
      } else {
        await db
          .delete(categoryFollows)
          .where(
            and(
              eq(categoryFollows.ownerId, ownerId),
              eq(categoryFollows.category, category),
            ),
          );
      }
      return { followed };
    },
  };
}

export async function discover(
  db: Database,
  { category, offset, limit }: DiscoverQuery,
  ageMonths: number | null,
  needsConfirmation: boolean,
) {
  const matches: DiscoveryItem[] = [];
  if (ageMonths !== null) {
    const rows =
      await db.execute<DiscoveryItem>(sql`select f.id as "sourceId",v.number::text as version,v.fields->>'title' as title,v.fields->>'author' as organization,'' as url,v.fields->>'text' as text,(v.fields#>>'{age,minMonths}')::int as "minMonths",(v.fields#>>'{age,maxMonths}')::int as "maxMonths"
    ${liveFrom} where v.status='live' and v.fields->>'discover'='true' and v.fields->'categories' ? ${category} and ${liveSource}
    and ${ageMonths} between (v.fields#>>'{age,minMonths}')::int and (v.fields#>>'{age,maxMonths}')::int
    order by v.published_at desc,f.id limit ${limit + 1} offset ${offset}`);
    matches.push(...rows.rows);
  }
  return {
    items: matches.slice(0, limit),
    hasMore: matches.length > limit,
    ageMonths,
    needsConfirmation,
  };
}
