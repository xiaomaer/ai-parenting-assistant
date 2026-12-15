import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import type { Database } from '../db/client.js';
import {
  conversations,
  conversationSummaries,
  runKnowledge,
  runs,
} from '../db/schema.js';
import { getChatInputError } from '@parenting/contracts';
import { usableMemoryHistory } from '../memories/context.js';
import {
  SummaryError,
  summaryFormat,
  summaryItemsSchema,
  type SummaryState,
  type SummarySource,
} from './summary.js';

type Run = typeof runs.$inferSelect;
type Conversation = typeof conversations.$inferSelect;
type Store = Pick<Database, 'select' | 'insert'>;

function eligible(run: Run, conversation: Conversation) {
  return and(
    eq(runs.ownerId, run.ownerId),
    eq(runs.conversationId, run.conversationId),
    eq(runs.conversationVersion, run.conversationVersion),
    eq(runs.mode, run.mode),
    eq(runs.status, 'completed'),
    isNull(runs.supersededAt),
    isNotNull(runs.inputText),
    usableMemoryHistory,
    gte(runs.createdAt, conversation.historyStartAt),
    sql`(
      ${runs.result}->>'answerType' in ('prototype', 'chat')
      or (${runs.result}->>'answerType' = 'knowledge-chat' and (
        ${runs.result}->>'knowledgeProvided' = 'false'
        or exists (
          select 1 from ${runKnowledge} binding
          where binding.run_id = ${runs.id} and binding.snapshot is not null
        )
      ))
    )`,
    sql`not exists (
      select 1 from ${runKnowledge} binding
      where binding.run_id = ${runs.id} and binding.invalidated_at is not null
    )`,
    sql`(${runs.createdAt}, ${runs.id}) < (select created_at, id from runs where id = ${run.id})`,
  );
}

export async function readSummaryState(
  db: Database,
  run: Run,
  conversation: Conversation,
  recentIds: readonly string[],
): Promise<SummaryState | null> {
  const [prior] = await db
    .select()
    .from(conversationSummaries)
    .where(
      and(
        eq(conversationSummaries.ownerId, run.ownerId),
        eq(conversationSummaries.conversationId, run.conversationId),
        eq(conversationSummaries.mode, run.mode),
      ),
    );
  const saved =
    prior &&
    prior.conversationVersion === conversation.version &&
    prior.summaryRevision === conversation.summaryRevision &&
    prior.historyStartAt.getTime() === conversation.historyStartAt.getTime()
      ? prior
      : null;
  const items = saved ? summaryItemsSchema.safeParse(saved.items) : null;
  if (saved && (saved.formatVersion !== summaryFormat || !items?.success))
    throw new SummaryError();
  const previousItems = items?.success ? items.data : [];
  const oldIds = previousItems.map((item) => item.sourceRunId);
  const old = saved
    ? await db
        .select({ id: runs.id, inputText: runs.inputText })
        .from(runs)
        .where(
          and(
            eligible(run, conversation),
            inArray(runs.id, [...oldIds, saved.coveredThroughId]),
          ),
        )
        .orderBy(asc(runs.createdAt), asc(runs.id))
    : [];
  if (
    saved &&
    (!old.some((source) => source.id === saved.coveredThroughId) ||
      previousItems.some(
        (item) =>
          !old.some(
            (source) =>
              source.id === item.sourceRunId && source.inputText === item.text,
          ),
      ))
  )
    throw new SummaryError();
  const boundary = recentIds[0] ?? run.id;
  const fresh = await db
    .select({
      id: runs.id,
      inputText: runs.inputText,
      createdAt: runs.createdAt,
    })
    .from(runs)
    .where(
      and(
        eligible(run, conversation),
        sql`(${runs.createdAt}, ${runs.id}) < (select created_at, id from runs where id = ${boundary})`,
        saved
          ? sql`(${runs.createdAt}, ${runs.id}) > (select created_at, id from runs where id = ${saved.coveredThroughId})`
          : undefined,
      ),
    )
    .orderBy(asc(runs.createdAt), asc(runs.id))
    .limit(1001);
  // 即使每条只有一个字符，1000 个带别名的完整候选也已超过 16000 字节。
  if (fresh.length > 1000) throw new SummaryError('CONTEXT_NEEDS_INPUT');
  if (!saved && !fresh.length) return null;
  const sources: SummarySource[] = [
    ...old
      .filter((source) => oldIds.includes(source.id))
      .map((source) => ({ id: source.id, text: source.inputText! })),
    ...fresh.map((source) => ({ id: source.id, text: source.inputText! })),
  ];
  if (sources.some((source) => getChatInputError(source.text)))
    throw new SummaryError();
  const end = fresh.at(-1);
  return {
    revision: conversation.summaryRevision,
    conversationVersion: conversation.version,
    historyStartAt: conversation.historyStartAt,
    coveredThroughAt: end?.createdAt ?? saved!.coveredThroughAt,
    coveredThroughId: end?.id ?? saved!.coveredThroughId,
    sources,
    items: previousItems,
    write: !!end,
  };
}

export async function validSummaryState(
  db: Store,
  run: Run,
  conversation: Conversation,
  state: SummaryState,
) {
  if (
    state.revision !== conversation.summaryRevision ||
    state.conversationVersion !== conversation.version ||
    state.historyStartAt.getTime() !== conversation.historyStartAt.getTime()
  )
    return false;
  const checked = summaryItemsSchema.safeParse(state.items);
  if (!checked.success) return false;
  const ids = [
    ...new Set([
      ...state.items.map((item) => item.sourceRunId),
      state.coveredThroughId,
    ]),
  ];
  const current = await db
    .select({ id: runs.id, text: runs.inputText })
    .from(runs)
    .where(and(eligible(run, conversation), inArray(runs.id, ids)));
  return (
    current.length === ids.length &&
    state.items.every((item) =>
      current.some(
        (source) => source.id === item.sourceRunId && source.text === item.text,
      ),
    )
  );
}

export async function writeSummaryState(
  db: Store,
  run: Run,
  state: SummaryState,
) {
  if (!state.write) return;
  const value = {
    ownerId: run.ownerId,
    conversationId: run.conversationId,
    mode: run.mode,
    conversationVersion: state.conversationVersion,
    historyStartAt: state.historyStartAt,
    summaryRevision: state.revision,
    formatVersion: summaryFormat,
    items: state.items,
    coveredThroughAt: state.coveredThroughAt,
    coveredThroughId: state.coveredThroughId,
    createdByRunId: run.id,
    updatedAt: new Date(),
  };
  await db
    .insert(conversationSummaries)
    .values(value)
    .onConflictDoUpdate({
      target: [
        conversationSummaries.conversationId,
        conversationSummaries.mode,
      ],
      set: value,
    });
}
