import { and, eq } from 'drizzle-orm';
import type {
  CategoryId,
  DiscoveryItem,
  DiscoverQuery,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { categoryFollows } from '../db/schema.js';
import { readActiveKnowledge } from '../knowledge/repository.js';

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
    const sources = await readActiveKnowledge(db);
    for (const {
      sourceId,
      version,
      metadata,
      originalText,
      chineseText,
    } of sources) {
      const { discovery, age } = metadata;
      if (
        discovery?.status !== 'allowed' ||
        !discovery.categories.includes(category) ||
        ageMonths < age.minMonths ||
        ageMonths > age.maxMonths
      )
        continue;
      matches.push({
        sourceId,
        version,
        title: metadata.title,
        organization: metadata.organization,
        url: metadata.url,
        text: chineseText ?? originalText!,
        minMonths: age.minMonths,
        maxMonths: age.maxMonths,
      });
    }
    matches.sort((a, b) => a.sourceId.localeCompare(b.sourceId, 'en'));
  }
  return {
    items: matches.slice(offset, offset + limit),
    hasMore: matches.length > offset + limit,
    ageMonths,
    needsConfirmation,
  };
}
