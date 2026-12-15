import { createHash } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  actionAttachment,
  getActionAttachmentError,
  getActionTextError,
  isRunResult,
  isKnowledgeChatAnswer,
  type ActionCard,
  type ActionContext,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import {
  actions,
  conversations,
  conversationSummaries,
  runKnowledge,
  runs,
} from '../db/schema.js';
import { readRunReferences } from '../knowledge/run-references.js';
import { readBackground } from '../children/backgrounds.js';
import { readRunMemory } from '../memories/context.js';
import { actionConflict, actionNotFound, ActionError } from './errors.js';

export type ActionTransaction = Parameters<
  Parameters<Database['transaction']>[0]
>[0];
export type ActionRow = typeof actions.$inferSelect;

export function actionHash(value: unknown): string {
  const canonical = (item: unknown): unknown =>
    Array.isArray(item)
      ? item.map(canonical)
      : item && typeof item === 'object'
        ? Object.fromEntries(
            Object.entries(item)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, v]) => [key, canonical(v)]),
          )
        : item;

  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

// 调用者持有知识维护锁；读取身份与正文，不发起外部服务。
export async function actionSource(
  tx: ActionTransaction,
  ownerId: string,
  runId: string,
  current = false,
) {
  const [run] = await tx
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.ownerId, ownerId)));
  if (!run) throw actionNotFound();
  const [conversation] = await tx
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.id, run.conversationId),
        eq(conversations.ownerId, ownerId),
      ),
    );
  if (!conversation) throw actionNotFound();
  if (run.memoryHistoryExcluded)
    throw actionConflict('记忆来源已纠正或失效，请重新提问');
  if (run.memoryContext) {
    const memory = await readRunMemory(
      tx,
      ownerId,
      conversation.childId,
      run.memoryContext,
    );
    if (memory?.version !== run.memoryContext.expectedVersion)
      throw actionConflict('记忆已变化，请重新提问');
  }
  if (
    run.status !== 'completed' ||
    run.reason !== 'OK' ||
    (run.mode !== 'google' && run.mode !== 'remote') ||
    run.supersededAt ||
    !isRunResult(run.result) ||
    !run.result.saveAllowed ||
    (current &&
      (run.conversationVersion !== conversation.version ||
        run.createdAt < conversation.historyStartAt))
  )
    throw actionConflict(
      '这条回答当前不能保存或带入，请使用完整且有效的新版回答',
    );
  const [binding] = await tx
    .select()
    .from(runKnowledge)
    .where(eq(runKnowledge.runId, run.id));
  if (binding?.invalidatedAt)
    throw actionConflict('来源或历史背景已失效，请重新提问');
  const knowledgeUsed =
    isKnowledgeChatAnswer(run.result) && run.result.knowledgeProvided;
  if (knowledgeUsed && !binding?.snapshot)
    throw actionConflict('来源绑定缺失，请重新提问');
  const references = binding?.snapshot
    ? await readRunReferences(tx, binding.snapshot, run.result)
    : [];
  const background = await readBackground(
    tx,
    conversation,
    run.conversationVersion,
  );
  return {
    run,
    result: run.result,
    conversation,
    background,
    knowledgeUsed,
    references,
    source: {
      runId: run.id,
      messageId: run.result.messageId,
      conversationId: conversation.id,
      conversationVersion: run.conversationVersion,
      resultHash: actionHash(run.result),
    },
  };
}

export async function projectAction(
  tx: ActionTransaction,
  row: ActionRow,
): Promise<ActionCard> {
  let sourceState: ActionCard['sourceState'] = 'available';
  let references: ActionCard['references'] = [];
  let knowledgeUsed = false;
  try {
    const source = await actionSource(tx, row.ownerId, row.sourceRunId);
    if (actionHash(source.source) !== actionHash(row.source))
      throw actionConflict();
    references = source.references;
    knowledgeUsed = source.knowledgeUsed;
  } catch (error) {
    sourceState =
      error instanceof ActionError && [404, 409].includes(error.statusCode)
        ? 'needs_review'
        : 'unavailable';
  }
  return {
    id: row.id,
    version: row.version,
    source: row.source,
    subjectName: row.subjectName,
    age: row.age,
    sourceCreatedAt: row.sourceCreatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    title: sourceState === 'available' ? row.title : '待复核的历史行动',
    steps: sourceState === 'available' ? row.steps : '',
    conditions: sourceState === 'available' ? row.conditions : '',
    feedback: row.feedback,
    sourceState,
    knowledgeUsed,
    references,
  };
}

export async function validateActionContext(
  tx: ActionTransaction,
  ownerId: string,
  conversationId: string,
  context: ActionContext,
) {
  const [row] = await tx
    .select()
    .from(actions)
    .where(and(eq(actions.ownerId, ownerId), eq(actions.id, context.actionId)))
    .for('update');
  if (!row) throw actionNotFound();
  if (
    row.version !== context.expectedVersion ||
    row.conversationId !== conversationId
  )
    throw actionConflict();
  const card = await projectAction(tx, row);
  if (card.sourceState !== 'available')
    throw actionConflict('行动来源待复核，暂时不能带入讨论');
  const [source] = await tx
    .select({
      memoryContext: runs.memoryContext,
      sourceVersion: runs.conversationVersion,
      resetVersion: conversations.deletionResetVersion,
    })
    .from(runs)
    .innerJoin(conversations, eq(conversations.id, runs.conversationId))
    .where(and(eq(runs.id, row.sourceRunId), eq(runs.ownerId, ownerId)));
  if (!source || source.sourceVersion < source.resetVersion)
    throw actionConflict('会话历史已重置，旧行动只供回看，请重新提问');
  if (source?.memoryContext)
    throw actionConflict(
      '该行动来自带记忆的回答，请在本轮直接选择需要引用的记忆',
    );
  if (!context.excerpt.trim())
    throw new ActionError(400, 'BAD_REQUEST', '请选择本次带入的步骤');
  const textError = getActionTextError(context.excerpt);
  if (textError) throw new ActionError(400, 'BAD_REQUEST', textError);
  const payload = actionAttachment(card, context);
  const error = getActionAttachmentError(payload);
  if (error) throw new ActionError(400, 'BAD_REQUEST', error);
  return payload;
}

// 来源墓碑或编辑分支影响已带入行动的新背景时，同样推进历史屏障。
export async function reconcileActionContexts(tx: ActionTransaction) {
  const attached = await tx
    .select({
      run: runs,
      action: actions,
      invalidatedAt: runKnowledge.invalidatedAt,
      supersededAt: sql<Date | null>`source.superseded_at`,
    })
    .from(runs)
    .leftJoin(
      actions,
      and(
        eq(actions.id, sql`${runs.actionContext}->>'actionId'`),
        eq(actions.ownerId, runs.ownerId),
      ),
    )
    .leftJoin(sql`runs source`, sql`source.id = ${actions.sourceRunId}`)
    .leftJoin(runKnowledge, eq(runKnowledge.runId, actions.sourceRunId))
    .where(sql`${runs.actionContext} is not null`);
  const invalid = attached.filter(
    (item) => !item.action || item.invalidatedAt || item.supersededAt,
  );
  const now = new Date();
  for (const id of [
    ...new Set(invalid.map((item) => item.run.conversationId)),
  ].sort()) {
    const [conversation] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .for('update');
    if (!conversation) continue;
    const affected = invalid.some(
      (item) =>
        item.run.conversationId === id &&
        item.run.conversationVersion === conversation.version &&
        !item.run.supersededAt,
    );
    const targets = affected
      ? await tx
          .select({ id: runs.id })
          .from(runs)
          .where(
            and(
              eq(runs.conversationId, id),
              eq(runs.conversationVersion, conversation.version),
            ),
          )
      : invalid
          .filter((item) => item.run.conversationId === id)
          .map((item) => ({ id: item.run.id }));
    if (affected) {
      await tx
        .update(conversations)
        .set({
          version: conversation.version + 1,
          historyStartAt: now,
          summaryRevision: sql`${conversations.summaryRevision}+1`,
        })
        .where(eq(conversations.id, id));
      await tx
        .delete(conversationSummaries)
        .where(eq(conversationSummaries.conversationId, id));
    }
    if (!targets.length) continue;
    const ids = targets.map((item) => item.id);
    await tx
      .update(runs)
      .set({ actionContext: null, actionPayload: null, activity: [] })
      .where(inArray(runs.id, ids));
    await tx
      .insert(runKnowledge)
      .values(
        ids.map((runId) => ({
          runId,
          invalidatedAt: now,
          reason: 'CONTEXT_RESET' as const,
        })),
      )
      .onConflictDoNothing();
    await tx
      .update(runKnowledge)
      .set({ invalidatedAt: now, reason: 'CONTEXT_RESET' })
      .where(
        and(
          inArray(runKnowledge.runId, ids),
          isNull(runKnowledge.invalidatedAt),
        ),
      );
  }
}
