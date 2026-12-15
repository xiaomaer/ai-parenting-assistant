import { and, eq, sql } from 'drizzle-orm';
import {
  activeRunStatuses,
  type ConversationDeletionCounts,
  type ConversationDeletionPreview,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import {
  actions,
  conversationBackgrounds,
  conversations,
  conversationSummaries,
  memories,
  runKnowledge,
  runs,
} from '../db/schema.js';
import { deletionFingerprint } from './preview-token.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
const activeStatuses = sql.join(
  activeRunStatuses.map((status) => sql`${status}`),
  sql`, `,
);

export async function conversationDeletionScope(
  tx: Transaction,
  ownerId: string,
  conversationId: string,
) {
  const [target] = await tx
    .select({
      childId: conversations.childId,
      question: conversations.question,
      subjectName: conversations.subjectName,
      version: conversations.version,
      summaryRevision: conversations.summaryRevision,
      historyStartAt: conversations.historyStartAt,
      createdAt: conversations.createdAt,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.ownerId, ownerId),
        eq(conversations.id, conversationId),
      ),
    );
  if (!target) return null;

  const [scope] = (
    await tx.execute<{
      affected: ConversationDeletionCounts;
      footprint: unknown;
    }>(
      sql`
        with recursive scoped_chats as (
          select id, version, summary_revision, history_start_at
          from ${conversations}
          where owner_id = ${ownerId}
            and (id = ${conversationId} or child_id = ${target.childId})
        ), source_memories as (
          select id, version from ${memories}
          where owner_id = ${ownerId} and source_conversation_id = ${conversationId}
        ), linked_actions(id) as (
          select a.id
          from ${actions} a
          join ${runs} source on source.id = a.source_run_id and source.owner_id = a.owner_id
          join scoped_chats chat on chat.id = source.conversation_id
          where a.owner_id = ${ownerId}
            and (source.conversation_id = ${conversationId}
              or (source.memory_context is not null
                and source.memory_context->>'memoryId' in (select id from source_memories)))
          union
          select a.id
          from linked_actions previous
          join ${runs} source on source.owner_id = ${ownerId}
            and source.action_context->>'actionId' = previous.id
          join scoped_chats chat on chat.id = source.conversation_id
          join ${actions} a on a.owner_id = source.owner_id and a.source_run_id = source.id
        ), affected_actions as (
          select a.id, a.version,
            (a.feedback->>'attempt' is not null
              or a.feedback->>'helpfulness' is not null
              or length(trim(coalesce(a.feedback->>'reason', ''))) > 0) as has_feedback
          from ${actions} a
          join linked_actions linked using (id)
          where a.owner_id = ${ownerId}
        ), target_runs as (
          select id, status, superseded_at, conversation_version,
            input_text is not null as has_question,
            case when status = 'completed' then result->>'messageId' end as answer_id,
            (action_context is not null or action_payload is not null) as has_action,
            memory_context is not null as has_memory,
            action_context->>'actionId' as action_id,
            memory_context->>'memoryId' as memory_id
          from ${runs}
          where owner_id = ${ownerId} and conversation_id = ${conversationId}
        ), linked_runs as (
          select r.id, r.status, r.conversation_id,
            (r.conversation_version = chat.version and r.created_at >= chat.history_start_at
              and r.superseded_at is null) as current_history,
            case when r.action_context->>'actionId' in (select id from linked_actions)
              then r.action_context->>'actionId' end as action_id,
            case when r.memory_context->>'memoryId' in (select id from source_memories)
              then r.memory_context->>'memoryId' end as memory_id
          from ${runs} r
          join scoped_chats chat on chat.id = r.conversation_id
          where r.owner_id = ${ownerId} and r.conversation_id <> ${conversationId}
            and (r.action_context->>'actionId' in (select id from linked_actions)
              or (r.memory_context is not null
                and r.memory_context->>'memoryId' in (select id from source_memories)))
        ), scoped_summaries as (
          select s.conversation_id, s.mode, s.created_by_run_id, s.updated_at,
            (s.conversation_version = c.version and s.history_start_at = c.history_start_at
              and s.summary_revision = c.summary_revision) as current_summary,
            exists (
              select 1 from jsonb_array_elements(s.items) as item
              join linked_runs linked on linked.id = item->>'sourceRunId'
                and linked.conversation_id = s.conversation_id
            ) as linked_summary
          from ${conversationSummaries} s
          join scoped_chats c on c.id = s.conversation_id
          where s.owner_id = ${ownerId} and (s.conversation_id = ${conversationId}
            or s.conversation_id in (select conversation_id from linked_runs))
        ), reset_chats as (
          select version.id, version.version, version.summary_revision, version.history_start_at
          from scoped_chats version
          where version.id <> ${conversationId} and (
            version.id in (
              select conversation_id from linked_runs
              where current_history and status in ('completed', ${activeStatuses})
            ) or version.id in (
              select conversation_id from scoped_summaries where current_summary and linked_summary
            )
          )
        ), reset_history as (
          select r.id, r.status, r.result->>'messageId' as answer_id
          from ${runs} r
          join reset_chats c on c.id = r.conversation_id
          where r.owner_id = ${ownerId} and r.conversation_version = c.version
            and r.created_at >= c.history_start_at and r.superseded_at is null
        ), affected_summaries as (
          select * from scoped_summaries
          where conversation_id = ${conversationId} or linked_summary
            or conversation_id in (select id from reset_chats)
        ), active_runs as (
          select id, status from ${runs}
          where owner_id = ${ownerId} and status in (${activeStatuses})
            and (conversation_id = ${conversationId} or id in (select id from linked_runs)
              or conversation_id in (select id from reset_chats))
        ), backgrounds as (
          select version from ${conversationBackgrounds}
          where owner_id = ${ownerId} and conversation_id = ${conversationId}
        ), private_references as (
          select k.run_id, k.invalidated_at
          from ${runKnowledge} k
          join target_runs r on r.id = k.run_id
        )
        select jsonb_build_object(
          'conversations', 1,
          'resetConversations', (select count(*) from reset_chats),
          'messages', (select count(*) filter (where has_question)
            + count(answer_id) filter (where has_question) from target_runs),
          'activeRuns', (select count(*) from active_runs),
          'summaries', (select count(*) from affected_summaries),
          'actions', (select count(*) from affected_actions),
          'feedbacks', (select count(*) from affected_actions where has_feedback),
          'memories', (select count(*) from source_memories),
          'backgrounds', (select count(*) from backgrounds),
          'privateReferences', (select count(*) from private_references),
          'attachments', (select count(*) filter (where has_action)
            + count(*) filter (where has_memory) from target_runs)
            + (select count(action_id) + count(memory_id) from linked_runs)
        ) as affected,
        jsonb_build_array(
          (select jsonb_agg(r order by id) from target_runs r),
          (select jsonb_agg(m order by id) from source_memories m),
          (select jsonb_agg(a order by id) from affected_actions a),
          (select jsonb_agg(r order by id) from linked_runs r),
          (select jsonb_agg(c order by id) from reset_chats c),
          (select jsonb_agg(r order by id) from reset_history r),
          (select jsonb_agg(s order by conversation_id, mode) from affected_summaries s),
          (select jsonb_agg(r order by id) from active_runs r),
          (select jsonb_agg(version order by version) from backgrounds),
          (select jsonb_agg(k order by run_id) from private_references k)
        ) as footprint
      `,
    )
  ).rows;
  if (!scope) throw new Error('无法计算会话删除范围');

  const conversation: ConversationDeletionPreview['conversation'] = {
    question: target.question,
    subjectName: target.subjectName,
    kind: target.childId ? 'child' : 'temporary',
    createdAt: target.createdAt.toISOString(),
  };
  return {
    conversation,
    affected: scope.affected,
    hash: deletionFingerprint([target, scope.footprint]),
  };
}
