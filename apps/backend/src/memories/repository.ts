import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import {
  activeRunStatuses,
  getChatInputError,
  normalizeChatInput,
  type ApiError,
  type Memory,
  type MemoryCreate,
  type MemoryListQuery,
  type MemoryUpdate,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import {
  conversations,
  conversationSummaries,
  memories,
  memoryOperations,
  profiles,
  runs,
} from '../db/schema.js';
import { lockKnowledgeMutation } from '../knowledge/vector-cleanup.js';
import { terminalActivity } from '../runs/activity.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Reader = Pick<Database, 'select'>;
type MemoryRow = typeof memories.$inferSelect & { currentSource: boolean };

export class MemoryError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ApiError['code'],
    message: string,
  ) {
    super(message);
  }
}

const currentSource = sql<boolean>`
  ${runs.supersededAt} is null
  and ${runs.conversationVersion} = ${conversations.version}
  and ${runs.createdAt} >= ${conversations.historyStartAt}
  and not ${runs.memoryHistoryExcluded}
`;

async function invalidatePreviousMemory(
  tx: Transaction,
  ownerId: string,
  id: string,
  source: Pick<
    typeof memories.$inferSelect,
    'sourceRunId' | 'sourceConversationId'
  >,
) {
  const [previous] = await tx
    .select({ current: currentSource })
    .from(runs)
    .innerJoin(conversations, eq(conversations.id, runs.conversationId))
    .where(and(eq(runs.id, source.sourceRunId), eq(runs.ownerId, ownerId)));

  await tx
    .update(runs)
    .set({ memoryHistoryExcluded: true })
    .where(and(eq(runs.id, source.sourceRunId), eq(runs.ownerId, ownerId)));
  await tx
    .delete(conversationSummaries)
    .where(
      and(
        eq(conversationSummaries.ownerId, ownerId),
        eq(conversationSummaries.conversationId, source.sourceConversationId),
        or(
          eq(conversationSummaries.coveredThroughId, source.sourceRunId),
          sql`${conversationSummaries.items} @> ${JSON.stringify([{ sourceRunId: source.sourceRunId }])}::jsonb`,
        ),
      ),
    );
  // 该会话的活动运行可能已读入原消息或摘要，其他会话只停止显式引用旧版本的运行。
  await tx
    .update(runs)
    .set({
      status: 'rejected',
      reason: 'CONTEXT_CHANGED',
      result: null,
      activity: terminalActivity('interrupted'),
    })
    .where(
      and(
        eq(runs.ownerId, ownerId),
        inArray(runs.status, [...activeRunStatuses]),
        or(
          sql`${runs.memoryContext} is not null and ${runs.memoryContext}->>'memoryId' = ${id}`,
          previous?.current
            ? eq(runs.conversationId, source.sourceConversationId)
            : undefined,
        ),
      ),
    );
}

function notFound() {
  return new MemoryError(404, 'NOT_FOUND', '接口不存在');
}

function normalizeMemory(text: string) {
  const error = getChatInputError(text);
  if (error) throw new MemoryError(400, 'BAD_REQUEST', error);
  return normalizeChatInput(text);
}

function memoryView(row: MemoryRow): Memory {
  return {
    id: row.id,
    childId: row.childId,
    text: row.text,
    source: {
      conversationId: row.sourceConversationId,
      runId: row.sourceRunId,
    },
    sourceState: row.currentSource ? 'current' : 'historical',
    confirmedAt: row.confirmedAt.toISOString(),
    version: row.version,
  };
}

function readMemories(store: Reader) {
  return store
    .select({ record: memories, currentSource })
    .from(memories)
    .innerJoin(
      conversations,
      eq(conversations.id, memories.sourceConversationId),
    )
    .innerJoin(runs, eq(runs.id, memories.sourceRunId));
}

async function getMemory(store: Reader, ownerId: string, id: string) {
  const [row] = await readMemories(store).where(
    and(eq(memories.ownerId, ownerId), eq(memories.id, id)),
  );
  if (!row) throw notFound();
  return memoryView({ ...row.record, currentSource: row.currentSource });
}

async function claimOperation(
  tx: Transaction,
  ownerId: string,
  operationId: string,
  memoryId: string,
  fields: (string | number)[],
) {
  const requestHash = createHash('sha256')
    .update(JSON.stringify(fields))
    .digest('hex');
  const [claimed] = await tx
    .insert(memoryOperations)
    .values({ ownerId, operationId, memoryId, requestHash })
    .onConflictDoNothing()
    .returning({ operationId: memoryOperations.operationId });
  if (claimed) return null;
  const [prior] = await tx
    .select()
    .from(memoryOperations)
    .where(
      and(
        eq(memoryOperations.ownerId, ownerId),
        eq(memoryOperations.operationId, operationId),
      ),
    );
  if (prior?.requestHash !== requestHash)
    throw new MemoryError(
      409,
      'CONFLICT',
      '操作编号已用于其他内容，请重新确认',
    );
  return prior.memoryId;
}

export function memoryRepository(db: Database) {
  return {
    async list(ownerId: string, { childId, limit, offset }: MemoryListQuery) {
      const [child] = await db
        .select({ id: profiles.id })
        .from(profiles)
        .where(and(eq(profiles.id, childId), eq(profiles.ownerId, ownerId)));
      if (!child) throw notFound();
      const rows = await readMemories(db)
        .where(
          and(eq(memories.ownerId, ownerId), eq(memories.childId, childId)),
        )
        .orderBy(desc(memories.confirmedAt), desc(memories.id))
        .limit(limit + 1)
        .offset(offset);
      return {
        items: rows
          .slice(0, limit)
          .map((row) =>
            memoryView({ ...row.record, currentSource: row.currentSource }),
          ),
        hasMore: rows.length > limit,
      };
    },

    get(ownerId: string, id: string) {
      return getMemory(db, ownerId, id);
    },

    create(ownerId: string, input: MemoryCreate) {
      const text = normalizeMemory(input.text);
      const { conversationId, runId } = input.source;
      return db.transaction(async (tx) => {
        await lockKnowledgeMutation(tx);
        const id = randomUUID();
        const prior = await claimOperation(tx, ownerId, input.operationId, id, [
          'create',
          conversationId,
          runId,
          text,
        ]);
        if (prior) return getMemory(tx, ownerId, prior);

        const [conversation] = await tx
          .select({ childId: conversations.childId })
          .from(conversations)
          .where(
            and(
              eq(conversations.id, conversationId),
              eq(conversations.ownerId, ownerId),
            ),
          )
          .for('update');
        if (!conversation) throw notFound();

        const [source] = await tx
          .select({ current: currentSource })
          .from(runs)
          .innerJoin(conversations, eq(conversations.id, runs.conversationId))
          .where(
            and(
              eq(runs.id, runId),
              eq(runs.conversationId, conversationId),
              eq(runs.ownerId, ownerId),
              isNotNull(runs.inputText),
            ),
          );
        if (!source) throw notFound();
        if (!conversation.childId)
          throw new MemoryError(
            409,
            'CONFLICT',
            '请从已绑定孩子的会话保存记忆',
          );
        if (!source.current)
          throw new MemoryError(
            409,
            'CONFLICT',
            '消息已退出当前历史，请重新选择',
          );

        await tx.insert(memories).values({
          id,
          ownerId,
          childId: conversation.childId,
          sourceConversationId: conversationId,
          sourceRunId: runId,
          text,
        });
        return getMemory(tx, ownerId, id);
      });
    },

    update(ownerId: string, id: string, input: MemoryUpdate) {
      const text = normalizeMemory(input.text);
      return db.transaction(async (tx) => {
        await lockKnowledgeMutation(tx);
        const prior = await claimOperation(tx, ownerId, input.operationId, id, [
          'update',
          id,
          input.expectedVersion,
          text,
        ]);
        if (prior) return getMemory(tx, ownerId, prior);

        const [updated] = await tx
          .update(memories)
          .set({ text, version: sql`${memories.version} + 1` })
          .where(
            and(
              eq(memories.id, id),
              eq(memories.ownerId, ownerId),
              eq(memories.version, input.expectedVersion),
            ),
          )
          .returning({
            sourceRunId: memories.sourceRunId,
            sourceConversationId: memories.sourceConversationId,
          });
        if (!updated) {
          await getMemory(tx, ownerId, id);
          throw new MemoryError(
            409,
            'CONFLICT',
            '记忆已变化，请重新加载后纠正',
          );
        }
        await invalidatePreviousMemory(tx, ownerId, id, updated);
        return getMemory(tx, ownerId, id);
      });
    },
  };
}
