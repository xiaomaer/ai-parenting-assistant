import { and, asc, count, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import {
  activeRunStatuses,
  type ApiError,
  type DataDeletionConfirm,
  type DataDeletionPreview,
  type DataDeletionReceipt,
  type DataDeletionReceiptTarget,
  type DataDeletionTarget,
  type RecoverableDataDeletionReceipt,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import {
  actionOperations,
  actions,
  conversations,
  conversationSummaries,
  dataDeletionOperations,
  memories,
  memoryOperations,
  profiles,
  runs,
  user,
} from '../db/schema.js';
import { lockKnowledgeMutation } from '../knowledge/vector-cleanup.js';
import { terminalActivity } from '../runs/activity.js';
import { recordedRecoveryMutation } from './account-recovery.js';
import { actionDeletionScope, deleteActionScope } from './action-scope.js';
import {
  childDeletionScope,
  deleteChildScope,
  lockChildDeletionScope,
} from './child-scope.js';
import {
  conversationDeletionScope,
  deleteConversationScope,
  lockConversationDeletionScope,
} from './conversation-scope.js';
import { deletionFingerprint, deletionPreviewTokens } from './preview-token.js';
import type {
  AccountRecoveryJournal,
  RecoveryObject,
} from './recovery-journal.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
const deletionScopeTimeout = sql`set local statement_timeout = '8s'`;

export class DataDeletionError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ApiError['code'],
    message: string,
  ) {
    super(message);
  }
}

function changedScope() {
  return new DataDeletionError(
    409,
    'CONFLICT',
    '删除预览已失效，请重新确认影响范围',
  );
}

function childScope(tx: Transaction, ownerId: string, childId: string) {
  const filter = and(
    eq(conversations.ownerId, ownerId),
    eq(conversations.childId, childId),
  );
  const ids = tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(filter);
  return {
    filter,
    runs: and(eq(runs.ownerId, ownerId), inArray(runs.conversationId, ids)),
    summaries: and(
      eq(conversationSummaries.ownerId, ownerId),
      inArray(conversationSummaries.conversationId, ids),
    ),
  };
}

function memoryAttachment(id: string) {
  return sql`${runs.memoryContext} is not null and ${runs.memoryContext}->>'memoryId' = ${id}`;
}

async function memoryScope(
  tx: Transaction,
  ownerId: string,
  memoryId: string,
  confirm: boolean,
) {
  const [memory] = await tx
    .select()
    .from(memories)
    .where(and(eq(memories.id, memoryId), eq(memories.ownerId, ownerId)));
  if (!memory) return null;

  // 建会话也锁定孩子档案，持锁后计算范围才能隔离并发新会话。
  const profile = tx
    .select({
      id: profiles.id,
      displayName: profiles.displayName,
      version: profiles.version,
    })
    .from(profiles)
    .where(and(eq(profiles.id, memory.childId), eq(profiles.ownerId, ownerId)));
  const [child] = confirm ? await profile.for('update') : await profile;
  if (!child) return null;

  const scope = childScope(tx, ownerId, child.id);
  const chat = tx
    .select({
      id: conversations.id,
      version: conversations.version,
      revision: conversations.summaryRevision,
    })
    .from(conversations)
    .where(scope.filter)
    .orderBy(asc(conversations.id));
  const chats = confirm ? await chat.for('update') : await chat;
  const active = tx
    .select({ id: runs.id })
    .from(runs)
    .where(and(scope.runs, inArray(runs.status, [...activeRunStatuses])))
    .orderBy(asc(runs.id));
  const activeRuns = confirm ? await active.for('update') : await active;
  const [footprint] = await tx
    .select({ total: count() })
    .from(runs)
    .where(scope.runs);
  const summaries = await tx
    .select({
      conversationId: conversationSummaries.conversationId,
      mode: conversationSummaries.mode,
      runId: conversationSummaries.createdByRunId,
      updatedAt: conversationSummaries.updatedAt,
    })
    .from(conversationSummaries)
    .where(scope.summaries)
    .orderBy(
      asc(conversationSummaries.conversationId),
      asc(conversationSummaries.mode),
    );
  const attachments = await tx
    .select({ id: runs.id })
    .from(runs)
    .where(
      and(
        scope.runs,
        or(
          isNotNull(runs.actionContext),
          isNotNull(runs.actionPayload),
          memoryAttachment(memory.id),
        ),
      ),
    )
    .orderBy(asc(runs.id));

  // 只清理能沿原始轮次、记忆引用或行动附件定位到的行动副本。
  const derivedActions = (
    await tx.execute<{ id: string; version: number }>(sql`
    with recursive scoped_runs as (
      select r.id, r.action_context, r.memory_context from ${runs} r
      join ${conversations} c on c.id = r.conversation_id
      where r.owner_id = ${ownerId} and c.owner_id = ${ownerId} and c.child_id = ${child.id}
    ), related(id) as (
      select r.id from scoped_runs r
      where r.id = ${memory.sourceRunId} or r.memory_context->>'memoryId' = ${memory.id}
      union
      select r.id from related link
      join ${actions} a on a.source_run_id = link.id and a.owner_id = ${ownerId}
      join scoped_runs r on r.action_context->>'actionId' = a.id
    )
    select a.id, a.version from ${actions} a
    join scoped_runs source on source.id = a.source_run_id
    join related link on link.id = source.id
    where a.owner_id = ${ownerId} order by a.id
  `)
  ).rows;
  return {
    memory,
    child: { id: child.id, displayName: child.displayName },
    actionIds: derivedActions.map(({ id }) => id),
    affected: {
      conversations: chats.length,
      activeRuns: activeRuns.length,
      summaries: summaries.length,
      actions: derivedActions.length,
      attachments: attachments.length,
    },
    hash: deletionFingerprint([
      memory.id,
      memory.version,
      child,
      chats,
      activeRuns,
      footprint?.total,
      summaries,
      derivedActions,
      attachments,
    ]),
  };
}

async function deleteMemoryScope(
  tx: Transaction,
  ownerId: string,
  plan: NonNullable<Awaited<ReturnType<typeof memoryScope>>>,
) {
  const { memory, actionIds } = plan;
  const scope = childScope(tx, ownerId, memory.childId);
  await tx
    .update(conversations)
    .set({
      version: sql`${conversations.version} + 1`,
      deletionResetVersion: sql`${conversations.version} + 1`,
      summaryRevision: sql`${conversations.summaryRevision} + 1`,
      historyStartAt: sql`clock_timestamp()`,
    })
    .where(scope.filter);
  await tx.delete(conversationSummaries).where(scope.summaries);
  await tx
    .update(runs)
    .set({ actionContext: null, actionPayload: null })
    .where(
      and(
        scope.runs,
        or(isNotNull(runs.actionContext), isNotNull(runs.actionPayload)),
      ),
    );
  const selected = memoryAttachment(memory.id);
  await tx
    .update(runs)
    .set({
      memoryContext: sql`case when ${selected} then null else ${runs.memoryContext} end`,
      memoryHistoryExcluded: true,
    })
    .where(and(scope.runs, or(eq(runs.id, memory.sourceRunId), selected)));
  await tx
    .update(runs)
    .set({
      status: 'rejected',
      reason: 'CONTEXT_CHANGED',
      result: null,
      activity: terminalActivity('interrupted'),
    })
    .where(and(scope.runs, inArray(runs.status, [...activeRunStatuses])));
  if (actionIds.length) {
    await tx
      .delete(actionOperations)
      .where(
        and(
          eq(actionOperations.ownerId, ownerId),
          inArray(actionOperations.targetId, actionIds),
        ),
      );
    await tx
      .delete(actions)
      .where(and(eq(actions.ownerId, ownerId), inArray(actions.id, actionIds)));
  }
  await tx
    .delete(memoryOperations)
    .where(
      and(
        eq(memoryOperations.ownerId, ownerId),
        eq(memoryOperations.memoryId, memory.id),
      ),
    );
  await tx
    .delete(memories)
    .where(and(eq(memories.ownerId, ownerId), eq(memories.id, memory.id)));
}

async function planDeletion(
  tx: Transaction,
  ownerId: string,
  target: DataDeletionTarget,
  operationId: string,
): Promise<
  | {
      receipt: DataDeletionReceipt;
      hash: string;
      remove: () => Promise<void>;
      deletedChildCreateOperationId?: string | null;
    }
  | undefined
> {
  const { targetId, targetType } = target;
  const fields = {
    targetId,
    operationId,
    status: 'completed' as const,
    completedAt: new Date().toISOString(),
  };
  if (targetType === 'child') {
    const locked = await lockChildDeletionScope(tx, ownerId, targetId);
    if (!locked) return;
    const plan = await childDeletionScope(tx, ownerId, targetId);
    if (!plan) return;
    return {
      receipt: { ...fields, targetType, affected: plan.affected },
      hash: plan.hash,
      remove: () => deleteChildScope(tx, ownerId, plan),
      deletedChildCreateOperationId: locked.createOperationId,
    };
  }
  if (targetType === 'conversation') {
    const initial = await conversationDeletionScope(tx, ownerId, targetId);
    if (!initial) return;
    await lockConversationDeletionScope(tx, ownerId, initial);
    const plan = await conversationDeletionScope(tx, ownerId, targetId);
    if (!plan) return;
    return {
      receipt: { ...fields, targetType, affected: plan.affected },
      hash: plan.hash,
      remove: () => deleteConversationScope(tx, ownerId, plan),
    };
  }
  if (targetType === 'action') {
    const plan = await actionDeletionScope(tx, ownerId, targetId, true);
    if (!plan) return;
    return {
      receipt: { ...fields, targetType, affected: plan.affected },
      hash: plan.hash,
      remove: () => deleteActionScope(tx, ownerId, plan),
    };
  }
  const plan = await memoryScope(tx, ownerId, targetId, true);
  if (!plan) return;
  return {
    receipt: { ...fields, targetType, affected: plan.affected },
    hash: plan.hash,
    remove: () => deleteMemoryScope(tx, ownerId, plan),
  };
}

export async function replayObjectDeletion(
  tx: Transaction,
  entry: RecoveryObject,
) {
  const { ownerId, requestHash, receipt, deletedChildCreateOperationId } =
    entry;
  const [owner] = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, ownerId));
  if (!owner) return false;
  const { operationId, targetType, targetId } = receipt;
  const plan = await planDeletion(
    tx,
    ownerId,
    { targetType, targetId },
    operationId,
  );
  await plan?.remove();
  await tx.insert(dataDeletionOperations).values({
    ownerId,
    operationId,
    requestHash,
    receipt,
    deletedChildCreateOperationId,
  });
  return plan !== undefined;
}

export function dataDeletionRepository(
  db: Database,
  secret: string,
  journal?: AccountRecoveryJournal,
) {
  const tokens = deletionPreviewTokens(secret);
  const readOnly = {
    isolationLevel: 'repeatable read',
    accessMode: 'read only',
  } as const;
  return {
    preview(
      ownerId: string,
      target: DataDeletionTarget,
    ): Promise<DataDeletionPreview> {
      return db.transaction(async (tx) => {
        if (target.targetType === 'child') {
          await tx.execute(deletionScopeTimeout);
          const plan = await childDeletionScope(tx, ownerId, target.targetId);
          if (!plan)
            throw new DataDeletionError(404, 'NOT_FOUND', '接口不存在');
          return {
            ...target,
            child: plan.child,
            affected: plan.affected,
            keepsChatHistory: false,
            resetsChatContext: false,
            ...tokens.issue(ownerId, target, plan.hash),
          };
        }
        if (target.targetType === 'conversation') {
          await tx.execute(deletionScopeTimeout);
          const plan = await conversationDeletionScope(
            tx,
            ownerId,
            target.targetId,
          );
          if (!plan)
            throw new DataDeletionError(404, 'NOT_FOUND', '接口不存在');
          return {
            ...target,
            conversation: plan.conversation,
            affected: plan.affected,
            keepsChatHistory: false,
            resetsChatContext: plan.affected.resetConversations > 0,
            ...tokens.issue(ownerId, target, plan.hash),
          };
        }
        if (target.targetType === 'action') {
          const plan = await actionDeletionScope(tx, ownerId, target.targetId);
          if (!plan)
            throw new DataDeletionError(404, 'NOT_FOUND', '接口不存在');
          return {
            ...target,
            action: plan.action,
            affected: plan.affected,
            keepsChatHistory: true,
            resetsChatContext: plan.affected.conversations > 0,
            ...tokens.issue(ownerId, target, plan.hash),
          };
        }
        const plan = await memoryScope(tx, ownerId, target.targetId, false);
        if (!plan) throw new DataDeletionError(404, 'NOT_FOUND', '接口不存在');
        return {
          ...target,
          memoryText: plan.memory.text,
          child: plan.child,
          affected: plan.affected,
          keepsChatHistory: true,
          resetsChatContext: true,
          ...tokens.issue(ownerId, target, plan.hash),
        };
      }, readOnly);
    },

    confirm(
      ownerId: string,
      input: DataDeletionConfirm,
    ): Promise<DataDeletionReceipt> {
      const { operationId, targetType, targetId, previewToken } = input;
      const target = { targetType, targetId };
      const requestHash = deletionFingerprint([
        targetType,
        targetId,
        previewToken,
      ]);
      return recordedRecoveryMutation(db, journal, async (tx, prepare) => {
        if (targetType === 'conversation' || targetType === 'child')
          await tx.execute(deletionScopeTimeout);
        await lockKnowledgeMutation(tx);
        const [prior] = await tx
          .select()
          .from(dataDeletionOperations)
          .where(
            and(
              eq(dataDeletionOperations.ownerId, ownerId),
              eq(dataDeletionOperations.operationId, operationId),
            ),
          );
        if (prior) {
          if (prior.requestHash !== requestHash)
            throw new DataDeletionError(
              409,
              'CONFLICT',
              '操作编号已用于其他删除请求',
            );
          return prior.receipt;
        }
        const expected = tokens.read(ownerId, target, previewToken);
        if (!expected) throw changedScope();
        const plan = await planDeletion(tx, ownerId, target, operationId);
        if (
          !plan ||
          plan.hash !== expected.scope ||
          expected.expires <= Date.now()
        )
          throw changedScope();
        const { receipt, deletedChildCreateOperationId = null } = plan;
        await prepare({
          kind: 'object',
          ownerId,
          requestHash,
          receipt,
          deletedChildCreateOperationId,
        });
        if (expected.expires <= Date.now()) throw changedScope();
        await plan.remove();
        await tx.insert(dataDeletionOperations).values({
          ownerId,
          operationId,
          requestHash,
          receipt,
          deletedChildCreateOperationId,
        });
        return receipt;
      });
    },

    async receipt(
      ownerId: string,
      target: DataDeletionReceiptTarget,
    ): Promise<RecoverableDataDeletionReceipt> {
      const [row] = await db
        .select({ receipt: dataDeletionOperations.receipt })
        .from(dataDeletionOperations)
        .where(
          and(
            eq(dataDeletionOperations.ownerId, ownerId),
            sql`${dataDeletionOperations.receipt}->>'targetType' = ${target.targetType}`,
            sql`${dataDeletionOperations.receipt}->>'targetId' = ${target.targetId}`,
          ),
        )
        .limit(1);
      if (!row || row.receipt.targetType !== target.targetType)
        throw new DataDeletionError(404, 'NOT_FOUND', '接口不存在');
      return row.receipt;
    },
  };
}
