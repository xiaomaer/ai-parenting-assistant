import { and, desc, eq, lte } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { conversationBackgrounds, conversations } from '../db/schema.js';

type Store = Pick<Database, 'select'>;

export async function readBackground(
  store: Store,
  conversation: typeof conversations.$inferSelect,
  version = conversation.version,
) {
  const [saved] = await store
    .select()
    .from(conversationBackgrounds)
    .where(
      and(
        eq(conversationBackgrounds.conversationId, conversation.id),
        eq(conversationBackgrounds.ownerId, conversation.ownerId),
        lte(conversationBackgrounds.version, version),
      ),
    )
    .orderBy(desc(conversationBackgrounds.version))
    .limit(1);
  return (
    saved ?? {
      conversationId: conversation.id,
      ownerId: conversation.ownerId,
      version: 1,
      subjectName: conversation.subjectName,
      age: conversation.age,
      startedAt: conversation.createdAt,
    }
  );
}
