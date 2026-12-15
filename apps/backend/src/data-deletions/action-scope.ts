import { and, asc, count, eq, inArray, or, sql } from 'drizzle-orm';
import { activeRunStatuses, type ActionFeedback } from '@parenting/contracts';
import { projectAction } from '../action-cards/validity.js';
import type { Database } from '../db/client.js';
import {
  actionOperations,
  actions,
  conversations,
  conversationSummaries,
  runs,
} from '../db/schema.js';
import { terminalActivity } from '../runs/activity.js';
import { deletionFingerprint } from './preview-token.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export async function actionDeletionScope(
  tx: Transaction,
  ownerId: string,
  actionId: string,
  confirming = false,
) {
  const [target] = await tx
    .select()
    .from(actions)
    .where(and(eq(actions.ownerId, ownerId), eq(actions.id, actionId)));
  if (!target) return null;

  // 按已保存的附件与来源轮次查找派生卡片，同一个来源上的独立保存不参与。
  const related = (
    await tx.execute<{
      id: string;
      version: number;
      feedback: ActionFeedback;
    }>(sql`
      with recursive linked_actions(id) as (
        select ${actionId}::text
        union
        select derived.id
        from linked_actions linked
        join ${runs} source
          on source.owner_id = ${ownerId}
          and source.action_context->>'actionId' = linked.id
        join ${actions} derived
          on derived.owner_id = source.owner_id and derived.source_run_id = source.id
      )
      select a.id, a.version, a.feedback
      from linked_actions linked
      join ${actions} a on a.id = linked.id and a.owner_id = ${ownerId}
      order by a.id
    `)
  ).rows;

  const actionIds = related.map(({ id }) => id);
  const linked = and(
    eq(runs.ownerId, ownerId),
    inArray(sql<string>`${runs.actionContext}->>'actionId'`, actionIds),
  );
  if (confirming) {
    // 准入与行动写入先取得知识维护锁；会话锁按固定顺序取得。
    const linkedChats = tx
      .select({ id: runs.conversationId })
      .from(runs)
      .where(linked);
    await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.ownerId, ownerId),
          inArray(conversations.id, linkedChats),
        ),
      )
      .orderBy(asc(conversations.id))
      .for('update');
  }
  const attachmentQuery = tx
    .select({
      id: runs.id,
      conversationId: runs.conversationId,
      status: runs.status,
      current: sql<boolean>`
        ${runs.conversationVersion} = ${conversations.version}
        and ${runs.createdAt} >= ${conversations.historyStartAt}
        and ${runs.supersededAt} is null
      `,
    })
    .from(runs)
    .innerJoin(
      conversations,
      and(
        eq(conversations.id, runs.conversationId),
        eq(conversations.ownerId, ownerId),
      ),
    )
    .where(linked)
    .orderBy(asc(runs.id));
  const attachments = confirming
    ? await attachmentQuery.for('update', { of: runs })
    : await attachmentQuery;
  const attachmentIds = attachments.map(({ id }) => id);
  const activeStatuses = new Set<string>(activeRunStatuses);
  const conversationIds = [
    ...new Set(
      attachments
        .filter(
          ({ current, status }) =>
            current && (status === 'completed' || activeStatuses.has(status)),
        )
        .map(({ conversationId }) => conversationId),
    ),
  ];
  const chats = await tx
    .select({
      id: conversations.id,
      version: conversations.version,
      summaryRevision: conversations.summaryRevision,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.ownerId, ownerId),
        inArray(conversations.id, conversationIds),
      ),
    )
    .orderBy(asc(conversations.id));
  const history = and(
    eq(runs.ownerId, ownerId),
    inArray(runs.conversationId, conversationIds),
  );
  const activeQuery = tx
    .select({ id: runs.id, status: runs.status })
    .from(runs)
    .where(
      and(
        eq(runs.ownerId, ownerId),
        or(
          inArray(runs.conversationId, conversationIds),
          inArray(runs.id, attachmentIds),
        ),
        inArray(runs.status, [...activeRunStatuses]),
      ),
    )
    .orderBy(asc(runs.id));
  const active = confirming
    ? await activeQuery.for('update')
    : await activeQuery;
  const [footprint] = await tx
    .select({ total: count() })
    .from(runs)
    .where(history);
  const summaries = await tx
    .select({
      conversationId: conversationSummaries.conversationId,
      mode: conversationSummaries.mode,
      runId: conversationSummaries.createdByRunId,
      updatedAt: conversationSummaries.updatedAt,
    })
    .from(conversationSummaries)
    .where(
      and(
        eq(conversationSummaries.ownerId, ownerId),
        inArray(conversationSummaries.conversationId, conversationIds),
      ),
    )
    .orderBy(
      asc(conversationSummaries.conversationId),
      asc(conversationSummaries.mode),
    );
  const { title, subjectName, sourceState } = await projectAction(tx, target);
  const action = { title, subjectName, sourceState };
  return {
    action,
    actionIds,
    attachmentIds,
    conversationIds,
    activeRunIds: active.map(({ id }) => id),
    affected: {
      conversations: chats.length,
      activeRuns: active.length,
      summaries: summaries.length,
      actions: related.length,
      attachments: attachments.length,
      feedbacks: related.filter(
        ({ feedback }) =>
          feedback.attempt || feedback.helpfulness || feedback.reason.trim(),
      ).length,
    },
    hash: deletionFingerprint([
      action,
      related.map(({ id, version }) => [id, version]),
      attachments,
      chats,
      active,
      footprint?.total,
      summaries,
    ]),
  };
}

export async function deleteActionScope(
  tx: Transaction,
  ownerId: string,
  plan: NonNullable<Awaited<ReturnType<typeof actionDeletionScope>>>,
) {
  if (plan.conversationIds.length) {
    await tx
      .update(conversations)
      .set({
        version: sql`${conversations.version} + 1`,
        deletionResetVersion: sql`${conversations.version} + 1`,
        summaryRevision: sql`${conversations.summaryRevision} + 1`,
        historyStartAt: sql`clock_timestamp()`,
      })
      .where(
        and(
          eq(conversations.ownerId, ownerId),
          inArray(conversations.id, plan.conversationIds),
        ),
      );
    await tx
      .delete(conversationSummaries)
      .where(
        and(
          eq(conversationSummaries.ownerId, ownerId),
          inArray(conversationSummaries.conversationId, plan.conversationIds),
        ),
      );
  }
  if (plan.activeRunIds.length) {
    await tx
      .update(runs)
      .set({
        status: 'rejected',
        reason: 'CONTEXT_CHANGED',
        result: null,
        activity: terminalActivity('interrupted'),
      })
      .where(
        and(eq(runs.ownerId, ownerId), inArray(runs.id, plan.activeRunIds)),
      );
  }
  if (plan.attachmentIds.length) {
    await tx
      .update(runs)
      .set({ actionContext: null, actionPayload: null })
      .where(
        and(eq(runs.ownerId, ownerId), inArray(runs.id, plan.attachmentIds)),
      );
  }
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
