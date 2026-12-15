import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  activeRunStatuses,
  type ChildDeletionCounts,
} from '@parenting/contracts';
import { lockChildCreateOperation } from '../children/create-operation.js';
import type { Database } from '../db/client.js';
import {
  actions,
  actionOperations,
  conversationBackgrounds,
  conversations,
  conversationSummaries,
  memories,
  memoryOperations,
  profiles,
  runKnowledge,
  runs,
} from '../db/schema.js';
import { deletionFingerprint } from './preview-token.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type ChildFootprint = {
  affected: ChildDeletionCounts;
  footprint: unknown;
  conversation_ids: string[];
  action_ids: string[];
  memory_ids: string[];
};
const activeStatuses = sql.join(
  activeRunStatuses.map((status) => sql`${status}`),
  sql`, `,
);

export async function childDeletionScope(
  tx: Transaction,
  ownerId: string,
  childId: string,
) {
  const [child] = await tx
    .select({
      id: profiles.id,
      displayName: profiles.displayName,
      version: profiles.version,
    })
    .from(profiles)
    .where(and(eq(profiles.id, childId), eq(profiles.ownerId, ownerId)));
  if (!child) return null;

  const [scope] = (
    await tx.execute<ChildFootprint>(sql`
      with scoped_chats as (
        select id, version, history_start_at, summary_revision from ${conversations}
        where owner_id = ${ownerId} and child_id = ${childId}
      ), scoped_runs as (
        select id, status, conversation_version, superseded_at,
          input_text is not null as has_question,
          case when status = 'completed' then result->>'messageId' end as answer_id,
          (action_context is not null or action_payload is not null) as has_action,
          memory_context is not null as has_memory,
          action_context->>'actionId' as action_id,
          memory_context->>'memoryId' as memory_id
        from ${runs}
        where owner_id = ${ownerId} and conversation_id in (select id from scoped_chats)
      ), scoped_actions as (
        select id, version,
          (feedback->>'attempt' is not null
            or feedback->>'helpfulness' is not null
            or length(trim(coalesce(feedback->>'reason', ''))) > 0) as has_feedback
        from ${actions}
        where owner_id = ${ownerId}
          and (child_id = ${childId} or conversation_id in (select id from scoped_chats))
      ), scoped_memories as (
        select id, version from ${memories}
        where owner_id = ${ownerId} and child_id = ${childId}
      ), scoped_backgrounds as (
        select conversation_id, version, started_at from ${conversationBackgrounds}
        where owner_id = ${ownerId} and conversation_id in (select id from scoped_chats)
      ), scoped_summaries as (
        select conversation_id, mode, created_by_run_id, updated_at from ${conversationSummaries}
        where owner_id = ${ownerId} and conversation_id in (select id from scoped_chats)
      ), scoped_references as (
        select run_id, invalidated_at from ${runKnowledge}
        where run_id in (select id from scoped_runs)
      )
      select jsonb_build_object(
        'conversations', (select count(*) from scoped_chats),
        'messages', (select count(*) filter (where has_question)
          + count(answer_id) filter (where has_question) from scoped_runs),
        'activeRuns', (select count(*) from scoped_runs where status in (${activeStatuses})),
        'summaries', (select count(*) from scoped_summaries),
        'actions', (select count(*) from scoped_actions),
        'feedbacks', (select count(*) from scoped_actions where has_feedback),
        'memories', (select count(*) from scoped_memories),
        'backgrounds', (select count(*) from scoped_backgrounds),
        'privateReferences', (select count(*) from scoped_references),
        'attachments', (select count(*) filter (where has_action)
          + count(*) filter (where has_memory) from scoped_runs)
      ) as affected,
      jsonb_build_array(
        (select jsonb_agg(c order by id) from scoped_chats c),
        (select jsonb_agg(r order by id) from scoped_runs r),
        (select jsonb_agg(a order by id) from scoped_actions a),
        (select jsonb_agg(m order by id) from scoped_memories m),
        (select jsonb_agg(b order by conversation_id, version) from scoped_backgrounds b),
        (select jsonb_agg(s order by conversation_id, mode) from scoped_summaries s),
        (select jsonb_agg(k order by run_id) from scoped_references k)
      ) as footprint,
      array(select id from scoped_chats order by id) as conversation_ids,
      array(select id from scoped_actions order by id) as action_ids,
      array(select id from scoped_memories order by id) as memory_ids
    `)
  ).rows;
  if (!scope) throw new Error('无法计算孩子档案删除范围');
  return {
    child: { id: child.id, displayName: child.displayName },
    affected: scope.affected,
    hash: deletionFingerprint([child, scope.footprint]),
    conversationIds: scope.conversation_ids,
    actionIds: scope.action_ids,
    memoryIds: scope.memory_ids,
  };
}

export async function lockChildDeletionScope(
  tx: Transaction,
  ownerId: string,
  childId: string,
) {
  const child = () =>
    tx
      .select({ createOperationId: profiles.operationId })
      .from(profiles)
      .where(and(eq(profiles.ownerId, ownerId), eq(profiles.id, childId)));

  const [initial] = await child();
  if (!initial) return null;

  if (initial.createOperationId)
    await lockChildCreateOperation(tx, ownerId, initial.createOperationId);
  // 建会话也锁档案，锁定之后才可读取最终会话集合。
  const [locked] = await child().for('update');
  if (!locked) return null;

  const chats = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.ownerId, ownerId),
        eq(conversations.childId, childId),
      ),
    )
    .orderBy(asc(conversations.id))
    .for('update');
  if (chats.length)
    await tx
      .select({ id: runs.id })
      .from(runs)
      .where(
        and(
          eq(runs.ownerId, ownerId),
          inArray(
            runs.conversationId,
            chats.map(({ id }) => id),
          ),
        ),
      )
      .orderBy(asc(runs.id))
      .for('update');
  return locked;
}

type ChildDeletionPlan = NonNullable<
  Awaited<ReturnType<typeof childDeletionScope>>
>;

export async function deleteChildScope(
  tx: Transaction,
  ownerId: string,
  plan: ChildDeletionPlan,
) {
  if (plan.memoryIds.length) {
    await tx
      .delete(memoryOperations)
      .where(
        and(
          eq(memoryOperations.ownerId, ownerId),
          inArray(memoryOperations.memoryId, plan.memoryIds),
        ),
      );
    await tx
      .delete(memories)
      .where(
        and(
          eq(memories.ownerId, ownerId),
          inArray(memories.id, plan.memoryIds),
        ),
      );
  }
  if (plan.actionIds.length) {
    await tx
      .delete(actionOperations)
      .where(
        and(
          eq(actionOperations.ownerId, ownerId),
          inArray(actionOperations.targetId, plan.actionIds),
        ),
      );
    await tx
      .delete(actions)
      .where(
        and(eq(actions.ownerId, ownerId), inArray(actions.id, plan.actionIds)),
      );
  }
  if (plan.conversationIds.length)
    await tx
      .delete(conversations)
      .where(
        and(
          eq(conversations.ownerId, ownerId),
          inArray(conversations.id, plan.conversationIds),
        ),
      );
  await tx
    .delete(profiles)
    .where(and(eq(profiles.ownerId, ownerId), eq(profiles.id, plan.child.id)));
}
