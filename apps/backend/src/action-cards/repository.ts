import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  activeRunStatuses,
  ageInMonths,
  answerText,
  getActionFieldsError,
  getActionTextError,
  getAgeError,
  needsAgeConfirmation,
  todayInShanghai,
  type ActionContinue,
  type ActionContinuation,
  type ActionCreate,
  type ActionFields,
  type ActionFeedbackUpdate,
  type ActionUpdate,
  type Pagination,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import {
  actions,
  actionOperations,
  conversations,
  conversationBackgrounds,
  conversationSummaries,
  profiles,
  runs,
} from '../db/schema.js';
import { lockKnowledgeMutation } from '../knowledge/vector-cleanup.js';
import { reconcileRunKnowledge } from '../knowledge/run-validity.js';
import { readBackground } from '../children/backgrounds.js';
import { actionConflict, actionNotFound, ActionError } from './errors.js';
import {
  actionHash,
  actionSource,
  projectAction,
  validateActionContext,
  type ActionRow,
  type ActionTransaction,
} from './validity.js';

const stepPreviewSegmenter = new Intl.Segmenter('zh', {
  granularity: 'grapheme',
});

export function actionRepository(db: Database) {
  async function transaction<T>(
    perform: (tx: ActionTransaction) => Promise<T>,
  ) {
    return db.transaction(async (tx) => {
      await lockKnowledgeMutation(tx);
      await reconcileRunKnowledge(tx);
      return perform(tx);
    });
  }

  async function owned(tx: ActionTransaction, ownerId: string, id: string) {
    const [initial] = await tx
      .select()
      .from(actions)
      .where(and(eq(actions.ownerId, ownerId), eq(actions.id, id)));
    if (!initial) throw actionNotFound();
    const [conversation] = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.ownerId, ownerId),
          eq(conversations.id, initial.conversationId),
        ),
      )
      .for('update');
    if (!conversation) throw actionNotFound();
    const [row] = await tx
      .select()
      .from(actions)
      .where(and(eq(actions.ownerId, ownerId), eq(actions.id, id)))
      .for('update');
    if (!row) throw actionNotFound();
    return { row, conversation };
  }

  async function operation(
    tx: ActionTransaction,
    ownerId: string,
    operationId: string,
    kind: string,
    body: object,
  ) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`parenting-action:${ownerId}:${operationId}`}))`,
    );
    const requestHash = actionHash({ kind, body });
    const [existing] = await tx
      .select()
      .from(actionOperations)
      .where(
        and(
          eq(actionOperations.ownerId, ownerId),
          eq(actionOperations.operationId, operationId),
        ),
      );
    if (
      existing &&
      (existing.kind !== kind || existing.requestHash !== requestHash)
    )
      throw actionConflict('操作编号已用于其他内容，请重新确认');
    return { existing, requestHash };
  }

  const fields = (input: ActionFields) => {
    const value = {
      title: input.title.trim(),
      steps: input.steps.trim(),
      conditions: input.conditions.trim(),
    };
    const error = getActionFieldsError(value);
    if (error) throw new ActionError(400, 'BAD_REQUEST', error);
    return value;
  };

  async function mutate(
    ownerId: string,
    id: string,
    input: ActionUpdate | ActionFeedbackUpdate,
    kind: 'edit' | 'feedback',
  ) {
    return transaction(async (tx) => {
      const { existing, requestHash } = await operation(
        tx,
        ownerId,
        input.operationId,
        kind,
        { id, ...input },
      );
      const { row } = await owned(tx, ownerId, id);
      if (existing) return projectAction(tx, row);
      if (row.version !== input.expectedVersion) throw actionConflict();
      let change: Partial<ActionRow>;
      if ('steps' in input) change = fields(input);
      else {
        const error = getActionTextError(input.reason);
        if (error) throw new ActionError(400, 'BAD_REQUEST', error);
        change = {
          feedback: {
            attempt: input.attempt,
            helpfulness: input.helpfulness,
            reason: input.reason.trim(),
          },
        };
      }
      const [updated] = await tx
        .update(actions)
        .set({ ...change, version: row.version + 1, updatedAt: new Date() })
        .where(
          and(
            eq(actions.id, id),
            eq(actions.ownerId, ownerId),
            eq(actions.version, input.expectedVersion),
          ),
        )
        .returning();
      if (!updated) throw actionConflict();
      await tx.insert(actionOperations).values({
        ownerId,
        operationId: input.operationId,
        kind,
        targetId: id,
        requestHash,
        appliedVersion: updated.version,
      });
      return projectAction(tx, updated);
    });
  }

  const historicalAge = (source: Awaited<ReturnType<typeof actionSource>>) =>
    source.background.age
      ? {
          kind: 'manual' as const,
          months: ageInMonths(
            source.background.age,
            todayInShanghai(source.background.startedAt),
          ),
          observedOn: todayInShanghai(source.background.startedAt),
        }
      : null;

  return {
    async draft(ownerId: string, runId: string) {
      return transaction(async (tx) => {
        const source = await actionSource(tx, ownerId, runId, true);
        let steps = answerText(source.result);
        if (source.result.answerType === 'knowledge-chat') {
          for (const citation of [...source.result.citations].reverse())
            steps = steps.slice(0, citation.start) + steps.slice(citation.end);
        }
        return {
          title: Array.from(source.run.inputText ?? '我的行动')
            .slice(0, 60)
            .join(''),
          steps,
          conditions: '',
          source: source.source,
          subjectName: source.background.subjectName,
          age: historicalAge(source),
          sourceCreatedAt: source.run.createdAt.toISOString(),
          knowledgeUsed: source.knowledgeUsed,
          references: source.references,
        };
      });
    },
    async create(ownerId: string, input: ActionCreate) {
      const value = fields(input);
      return transaction(async (tx) => {
        const { existing, requestHash } = await operation(
          tx,
          ownerId,
          input.operationId,
          'create',
          { source: input.source, ...value },
        );
        if (existing)
          return projectAction(
            tx,
            (await owned(tx, ownerId, existing.targetId)).row,
          );
        const source = await actionSource(
          tx,
          ownerId,
          input.source.runId,
          true,
        );
        if (actionHash(source.source) !== actionHash(input.source))
          throw actionConflict();
        const [row] = await tx
          .insert(actions)
          .values({
            id: randomUUID(),
            ownerId,
            childId: source.conversation.childId,
            conversationId: source.conversation.id,
            sourceRunId: source.run.id,
            source: source.source,
            subjectName: source.background.subjectName,
            age: historicalAge(source),
            sourceCreatedAt: source.run.createdAt,
            ...value,
          })
          .returning();
        await tx.insert(actionOperations).values({
          ownerId,
          operationId: input.operationId,
          kind: 'create',
          targetId: row!.id,
          requestHash,
          appliedVersion: row!.version,
        });
        return projectAction(tx, row!);
      });
    },
    list(ownerId: string, { limit, offset }: Pagination) {
      return transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(actions)
          .where(eq(actions.ownerId, ownerId))
          .orderBy(desc(actions.updatedAt), desc(actions.id))
          .limit(limit + 1)
          .offset(offset);
        const items = [];
        for (const row of rows.slice(0, limit)) {
          const card = await projectAction(tx, row);
          let steps = card.steps;
          let count = 0;
          for (const { index } of stepPreviewSegmenter.segment(steps)) {
            if (count === 160) {
              steps = steps.slice(0, index);
              break;
            }
            count++;
          }
          items.push({ ...card, steps, conditions: '', references: [] });
        }
        return { items, hasMore: rows.length > limit };
      });
    },
    get: (ownerId: string, id: string) =>
      transaction(async (tx) =>
        projectAction(tx, (await owned(tx, ownerId, id)).row),
      ),
    update: (ownerId: string, id: string, input: ActionUpdate) =>
      mutate(ownerId, id, input, 'edit'),
    feedback: (ownerId: string, id: string, input: ActionFeedbackUpdate) =>
      mutate(ownerId, id, input, 'feedback'),
    async continue(
      ownerId: string,
      id: string,
      input: ActionContinue,
    ): Promise<ActionContinuation> {
      return transaction(async (tx) => {
        const confirmed = input.confirmation;
        const op = confirmed
          ? await operation(tx, ownerId, confirmed.operationId, 'continue', {
              id,
              ...input,
            })
          : null;
        let { row, conversation } = await owned(tx, ownerId, id);
        if (row.version !== input.expectedVersion) throw actionConflict();
        const actionContext = {
          actionId: id,
          expectedVersion: row.version,
          excerpt: input.excerpt,
          feedbackFields: input.feedbackFields,
        };
        await validateActionContext(
          tx,
          ownerId,
          conversation.id,
          actionContext,
        );
        if (op?.existing) {
          if (conversation.version !== op.existing.appliedVersion)
            throw actionConflict('会话背景再次变化，请重新检查');
        } else if (conversation.version !== input.expectedConversationVersion)
          throw actionConflict('会话背景已变化，请重新检查');
        const active = await tx
          .select({ id: runs.id })
          .from(runs)
          .where(
            and(
              eq(runs.ownerId, ownerId),
              eq(runs.conversationId, conversation.id),
              inArray(runs.status, [...activeRunStatuses]),
            ),
          )
          .limit(1);
        if (active.length)
          throw actionConflict('请先在原会话停止正在生成的回答，再继续讨论');
        const old = await readBackground(tx, conversation);
        const [child] = conversation.childId
          ? await tx
              .select()
              .from(profiles)
              .where(
                and(
                  eq(profiles.id, conversation.childId),
                  eq(profiles.ownerId, ownerId),
                ),
              )
              .for('update')
          : [];
        if (conversation.childId && !child) throw actionNotFound();
        const now = new Date();
        const today = todayInShanghai(now);
        let age = child ? child.age : conversation.age;
        if (age?.kind === 'manual') age = { ...age, observedOn: today };
        const proposed = {
          subjectName: child?.displayName ?? conversation.subjectName,
          age,
          startedAt: now.toISOString(),
        };
        const current = {
          subjectName: old.subjectName,
          age: old.age,
          startedAt: old.startedAt.toISOString(),
        };

        const months = (value: typeof age, date: string) =>
          value ? ageInMonths(value, date) : null;

        const changed =
          proposed.subjectName !== current.subjectName ||
          actionHash(proposed.age) !== actionHash(current.age) ||
          months(proposed.age, today) !==
            months(current.age, todayInShanghai(old.startedAt));
        const needsConfirmation =
          changed ||
          needsAgeConfirmation(conversation.age) ||
          (!age && todayInShanghai(old.startedAt) !== today);
        if (op?.existing)
          return {
            state: 'ready',
            conversationId: conversation.id,
            expectedConversationVersion: conversation.version,
            childVersion: child?.version ?? null,
            current,
            proposed: current,
            actionContext,
          };
        if (!confirmed && needsConfirmation)
          return {
            state: 'confirmation_required',
            conversationId: conversation.id,
            expectedConversationVersion: conversation.version,
            childVersion: child?.version ?? null,
            current,
            proposed,
            actionContext,
          };
        if (confirmed) {
          if (
            child &&
            (child.version !== confirmed.expectedChildVersion ||
              actionHash(confirmed.age) !== actionHash(proposed.age))
          )
            throw actionConflict('孩子档案已变化，请重新检查最新背景');
          if (!child) proposed.age = confirmed.age;
          const error = getAgeError(proposed.age);
          if (error || needsAgeConfirmation(proposed.age))
            throw new ActionError(
              400,
              'BAD_REQUEST',
              error || '请确认今天的年龄',
            );
          if (
            needsConfirmation ||
            actionHash(proposed.age) !== actionHash(old.age)
          ) {
            const next = conversation.version + 1;
            // 新建会话可能尚无初始历史，先保存首次固定背景。
            await tx
              .insert(conversationBackgrounds)
              .values({
                conversationId: conversation.id,
                ownerId,
                version: 1,
                subjectName: conversation.subjectName,
                age: conversation.age,
                startedAt: conversation.createdAt,
              })
              .onConflictDoNothing();
            await tx.insert(conversationBackgrounds).values({
              conversationId: conversation.id,
              ownerId,
              version: next,
              subjectName: proposed.subjectName,
              age: proposed.age,
              startedAt: now,
            });
            const [updated] = await tx
              .update(conversations)
              .set({
                version: next,
                subjectName: proposed.subjectName,
                age: proposed.age,
                historyStartAt: now,
                summaryRevision: sql`${conversations.summaryRevision}+1`,
              })
              .where(
                and(
                  eq(conversations.id, conversation.id),
                  eq(conversations.ownerId, ownerId),
                  eq(conversations.version, conversation.version),
                ),
              )
              .returning();
            if (!updated) throw actionConflict();
            conversation = updated;
            await tx
              .delete(conversationSummaries)
              .where(eq(conversationSummaries.conversationId, conversation.id));
          }
          await tx.insert(actionOperations).values({
            ownerId,
            operationId: confirmed.operationId,
            kind: 'continue',
            targetId: id,
            requestHash: op!.requestHash,
            appliedVersion: conversation.version,
          });
        }
        return {
          state: 'ready',
          conversationId: conversation.id,
          expectedConversationVersion: conversation.version,
          childVersion: child?.version ?? null,
          current,
          proposed: confirmed ? proposed : current,
          actionContext,
        };
      });
    },
  };
}
