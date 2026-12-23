import { readBackground } from '../children/backgrounds.js';
import { readRunMemory, usableMemoryHistory } from '../memories/context.js';
import {
  validateActionContext,
  reconcileActionContexts,
} from '../action-cards/validity.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  and,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from 'drizzle-orm';
import {
  activeRunStatuses,
  ageInMonths,
  answerText,
  getChatInputError,
  getChatInputNotices,
  normalizeChatInput,
  todayInShanghai,
  type ApiError,
  type ChatTurn,
  type DemoScenario,
  type MemoryContext,
  type Pagination,
  type RunResult,
  isTextChatAnswer,
  isKnowledgeChatAnswer,
  isActivityList,
  isRunActivity,
  type RunActivity,
  isRunResult,
  isKnowledgeExcerptsAnswer,
  type RunCreate,
  type RunReason,
  type RunView,
  type TerminalRunStatus,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import {
  actions,
  conversations,
  conversationSummaries,
  memories,
  modelQuotaBuckets,
  profiles,
  runKnowledge,
  runs,
  session,
} from '../db/schema.js';
import type { ModelConfig } from '../models/config.js';
import type { ChatModelInput, ModelUsage } from '../models/models.js';
import { reconcileRunKnowledge } from '../knowledge/run-validity.js';
import { readRunReferences } from '../knowledge/run-references.js';
import { snapshotSchema } from '../knowledge/run-validity.js';
import { lockKnowledgeMutation } from '../knowledge/mutation-lock.js';
import { KnowledgeError } from '../knowledge/errors.js';
import { terminalActivity, type ActivityReporter } from './activity.js';
import { recentMessages, type SummaryState } from '../context/summary.js';
import {
  readSummaryState,
  validSummaryState,
  writeSummaryState,
} from '../context/repository.js';
import {
  buildRetrievalQuery,
  isKnowledgeFollowup,
  type RetrievalTurn,
} from './retrieval-query.js';

export class RunError extends Error {
  constructor(
    public statusCode: number,
    public code: ApiError['code'],
    message: string,
  ) {
    super(message);
  }
}
type RunRow = typeof runs.$inferSelect;
type RunTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type RunChange =
  | { status: 'streaming' | 'validating' }
  | { result: RunResult; summary?: SummaryState };

const active = (row: RunRow) =>
  (activeRunStatuses as readonly string[]).includes(row.status);

export const runView = (row: RunRow): RunView => ({
  activity: isActivityList(row.activity ?? []) ? (row.activity ?? []) : [],
  id: row.id,
  conversationId: row.conversationId,
  operationId: row.operationId,
  conversationVersion: row.conversationVersion,
  contextVersion: row.contextVersion,
  mode: row.mode,
  status: row.status,
  reason: row.reason,
  deadline: row.deadline.toISOString(),
  result: row.status === 'completed' ? row.result : null,
});

export function quotaWindows(now: Date) {
  return {
    minute: now.toISOString().slice(0, 16),
    day: new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now),
  };
}

export function runRepository(
  db: Database,
  config: ModelConfig,
  knowledgeEnabled = false,
) {
  const find = async (
    ownerId: string,
    id: string,
    store: Pick<Database, 'select'> = db,
  ) =>
    (
      await store
        .select()
        .from(runs)
        .where(and(eq(runs.ownerId, ownerId), eq(runs.id, id)))
    )[0];

  const notFound = () => new RunError(404, 'NOT_FOUND', '接口不存在');

  // 同一项目准入与发布共用事务锁；取消只锁 run，不依赖进程内控制器。
  const lockProject = (
    tx: Parameters<Parameters<Database['transaction']>[0]>[0],
    project: string,
  ) =>
    tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`parenting-model:${project}`}))`,
    );

  async function checkInTransaction(
    tx: RunTransaction,
    ownerId: string,
    id: string,
    change?: RunChange,
  ) {
    await lockKnowledgeMutation(tx);
    const initial = await find(ownerId, id, tx);
    if (!initial) throw notFound();
    await lockProject(tx, initial.project);
    const [conversation] = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, initial.conversationId),
          eq(conversations.ownerId, ownerId),
        ),
      )
      .for('update');
    const [row] = await tx
      .select()
      .from(runs)
      .where(and(eq(runs.ownerId, ownerId), eq(runs.id, id)))
      .for('update');
    if (!row) throw notFound();
    if (!active(row)) return row;
    const child = conversation?.childId
      ? (
          await tx
            .select()
            .from(profiles)
            .where(
              and(
                eq(profiles.id, conversation.childId),
                eq(profiles.ownerId, ownerId),
              ),
            )
            .for('update')
        )[0]
      : null;
    let reason: RunReason | null =
      !conversation ||
      conversation.version !== row.conversationVersion ||
      (row.inputText === null &&
        (child?.version ?? null) !== row.profileVersion)
        ? 'CONTEXT_CHANGED'
        : null;
    if (!reason && row.actionContext) {
      try {
        const payload = await validateActionContext(
          tx,
          ownerId,
          row.conversationId,
          row.actionContext,
        );
        if (payload !== row.actionPayload) reason = 'CONTEXT_CHANGED';
      } catch {
        reason = 'CONTEXT_CHANGED';
      }
    }
    if (!reason && row.memoryContext) {
      const memory = await readRunMemory(
        tx,
        ownerId,
        child?.id ?? null,
        row.memoryContext,
      );
      if (memory?.version !== row.memoryContext.expectedVersion)
        reason = 'CONTEXT_CHANGED';
    }
    if (
      change &&
      'result' in change &&
      change.summary &&
      conversation &&
      !(await validSummaryState(tx, row, conversation, change.summary))
    )
      reason = 'CONTEXT_CHANGED';
    if (active(row)) {
      const [origin] = await tx
        .select()
        .from(session)
        .where(
          and(eq(session.id, row.originSessionId), eq(session.userId, ownerId)),
        )
        .for('update');
      if (!origin || origin.expiresAt <= new Date()) reason = 'SESSION_ENDED';
      else if (row.deadline <= new Date()) reason = 'TIMEOUT';
    }
    if (reason)
      return (
        await tx
          .update(runs)
          .set({
            status:
              reason === 'CONTEXT_CHANGED'
                ? 'rejected'
                : reason === 'SESSION_ENDED'
                  ? 'cancelled'
                  : 'failed',
            reason,
            result: null,
            activity: terminalActivity(
              reason === 'SESSION_ENDED' ? 'cancelled' : 'interrupted',
            ),
          })
          .where(eq(runs.id, id))
          .returning()
      )[0]!;
    if (!active(row) || !change) return row;
    if ('result' in change && change.summary)
      await writeSummaryState(tx, row, change.summary);
    return (
      await tx
        .update(runs)
        .set(
          'result' in change
            ? {
                status: 'completed',
                reason: 'OK',
                result: change.result,
                activity: terminalActivity('succeeded'),
              }
            : change,
        )
        .where(eq(runs.id, id))
        .returning()
    )[0]!;
  }

  async function check(ownerId: string, id: string, change?: RunChange) {
    return db.transaction((tx) => checkInTransaction(tx, ownerId, id, change));
  }

  const refreshKnowledge = () =>
    db.transaction((tx) => reconcileRunKnowledge(tx), {
      isolationLevel: 'read committed',
    });

  async function view(row: RunRow): Promise<RunView> {
    const result = runView(row);
    if (row.status !== 'completed') return result;
    try {
      return await db.transaction(async (tx) => {
        await reconcileRunKnowledge(tx);
        const [current] = await tx
          .select({ binding: runKnowledge })
          .from(runs)
          .leftJoin(runKnowledge, eq(runKnowledge.runId, runs.id))
          .where(and(eq(runs.id, row.id), eq(runs.ownerId, row.ownerId)));
        if (!current) throw notFound();
        if (!isRunResult(row.result)) throw new Error('结果格式无效');
        const { binding } = current;
        return {
          ...result,
          activity: binding?.invalidatedAt ? [] : (result.activity ?? []),
          result:
            binding?.invalidatedAt ||
            ((row.result?.answerType === 'knowledge-excerpts' ||
              (isKnowledgeChatAnswer(row.result) &&
                row.result.knowledgeProvided)) &&
              !binding?.snapshot)
              ? null
              : result.result,
          ...(binding?.snapshot && !binding.invalidatedAt
            ? {
                references: await readRunReferences(
                  tx,
                  binding.snapshot,
                  row.result,
                ),
              }
            : {}),
          knowledge: {
            state: binding?.invalidatedAt
              ? 'invalidated'
              : binding?.snapshot
                ? 'verified'
                : isKnowledgeChatAnswer(row.result) &&
                    !row.result.knowledgeProvided &&
                    !binding?.snapshot
                  ? 'not_used'
                  : 'untracked',
            reason: binding?.reason ?? null,
            checkedAt: new Date().toISOString(),
          },
        };
      });
    } catch (error) {
      if (error instanceof RunError && error.statusCode === 404) throw error;
      return {
        ...result,
        result: null,
        knowledge: {
          state: 'unavailable',
          reason: null,
          checkedAt: new Date().toISOString(),
        },
      };
    }
  }

  async function reserveQuota(tx: RunTransaction, now: Date) {
    const windows = quotaWindows(now);
    const reservations = [
      {
        dimension: 'rpm',
        window: windows.minute,
        amount: 1,
        limit: config.rpm,
      },
      {
        dimension: 'tpm',
        window: windows.minute,
        amount: config.inputTokenReserve + config.maxOutputTokens,
        limit: config.tpm,
      },
      {
        dimension: 'rpd',
        window: windows.day,
        amount: 1,
        limit: config.rpd,
      },
    ];
    for (const bucket of reservations) {
      const id = createHash('sha256')
        .update(
          JSON.stringify([
            config.project,
            config.model,
            bucket.dimension,
            bucket.window,
          ]),
        )
        .digest('hex');
      const [prior] = await tx
        .select()
        .from(modelQuotaBuckets)
        .where(eq(modelQuotaBuckets.id, id));
      if ((prior?.reserved ?? 0) + bucket.amount > bucket.limit)
        throw new RunError(
          429,
          'RATE_LIMITED',
          '当前模型预留额度不足，请等待额度窗口重置',
        );
      await tx
        .insert(modelQuotaBuckets)
        .values({
          id,
          project: config.project,
          model: config.model,
          dimension: bucket.dimension,
          window: bucket.window,
          reserved: bucket.amount,
        })
        .onConflictDoUpdate({
          target: modelQuotaBuckets.id,
          set: {
            reserved: sql`${modelQuotaBuckets.reserved} + ${bucket.amount}`,
          },
        });
    }
  }

  async function readRecent(
    row: RunRow,
    conversation: typeof conversations.$inferSelect,
    knowledgeRequired = false,
  ) {
    const prior = await db
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.ownerId, row.ownerId),
          eq(runs.conversationId, row.conversationId),
          eq(runs.status, 'completed'),
          usableMemoryHistory,
          sql`(${runs.createdAt}, ${runs.id}) < (select created_at, id from runs where id = ${row.id})`,
          eq(runs.mode, row.mode),
          isNotNull(runs.inputText),
          eq(runs.conversationVersion, row.conversationVersion),
          isNull(runs.supersededAt),
          gte(runs.createdAt, conversation.historyStartAt),
          knowledgeRequired
            ? sql`exists (
              select 1 from ${runKnowledge} binding
              where binding.run_id = ${runs.id}
                and binding.snapshot is not null and binding.invalidated_at is null
            )`
            : undefined,
        ),
      )
      .orderBy(desc(runs.createdAt), desc(runs.id))
      .limit(6);
    const usable = [];
    for (const turn of prior) {
      if (
        (!isTextChatAnswer(turn.result) &&
          !isKnowledgeChatAnswer(turn.result)) ||
        getChatInputError(turn.inputText!)
      )
        continue;
      if (isKnowledgeChatAnswer(turn.result)) {
        const checked = await view(turn);
        if (checked.knowledge?.state === 'unavailable')
          throw new RunError(500, 'INTERNAL_ERROR', '历史回答依据暂时无法核验');
        if (!checked.result) continue;
      }
      usable.push({
        id: turn.id,
        inputText: turn.inputText!,
        text: answerText(turn.result),
      });
    }
    return recentMessages(usable);
  }

  return {
    check,
    checkInTransaction,
    view,
    async recover() {
      await db.transaction(async (tx) => {
        await lockProject(tx, config.project);
        await tx
          .update(runs)
          .set({
            status: 'failed',
            reason: 'INTERRUPTED',
            result: null,
            activity: terminalActivity('interrupted'),
          })
          .where(
            and(
              eq(runs.project, config.project),
              inArray(runs.status, [...activeRunStatuses]),
            ),
          );
      });
    },
    async safetyNotice(ownerId: string, conversationId: string, text: string) {
      if (getChatInputError(text)) return null;
      const notice = getChatInputNotices(text).find(
        (item) => item.kind === 'safety',
      );
      if (!notice) return null;
      const [conversation] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.ownerId, ownerId),
          ),
        );
      if (!conversation) throw notFound();
      return 'urgent-support' as const;
    },
    async create(
      ownerId: string,
      originSessionId: string,
      conversationId: string,
      input: RunCreate,
    ) {
      const [owned] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.ownerId, ownerId),
          ),
        );
      if (!owned) throw notFound();
      await refreshKnowledge();
      const inputText =
        input.message === undefined ? null : normalizeChatInput(input.message);
      const requestParts: unknown[] = [
        conversationId,
        input.expectedVersion,
        inputText ?? input.scenario,
      ];
      if ('actionContext' in input && input.actionContext)
        requestParts.push(input.actionContext);
      const discoveryRef =
        'discoveryRef' in input ? input.discoveryRef : undefined;
      if (discoveryRef)
        requestParts.push([
          'discovery',
          discoveryRef.sourceId,
          discoveryRef.version,
        ]);
      const memoryContext =
        'memoryContext' in input ? input.memoryContext : undefined;
      if (memoryContext)
        requestParts.push([
          'memory',
          memoryContext.memoryId,
          memoryContext.expectedVersion,
        ]);
      // 普通请求沿用既有摘要，升级后重试仍返回旧 run；只有编辑追加分支参数。
      if ('replacesRunId' in input || 'expectedHeadId' in input)
        requestParts.push(
          input.replacesRunId ?? null,
          input.expectedHeadId ?? null,
        );
      const requestHash = createHash('sha256')
        .update(JSON.stringify(requestParts))
        .digest('hex');
      return db.transaction(async (tx) => {
        await lockKnowledgeMutation(tx);
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`parenting-operation:${ownerId}:${input.operationId}`}))`,
        );
        await lockProject(tx, config.project);
        const [conversation] = await tx
          .select()
          .from(conversations)
          .where(
            and(
              eq(conversations.id, conversationId),
              eq(conversations.ownerId, ownerId),
            ),
          )
          .for('update');
        if (!conversation) throw notFound();
        const [existing] = await tx
          .select()
          .from(runs)
          .where(
            and(
              eq(runs.ownerId, ownerId),
              eq(runs.operationId, input.operationId),
            ),
          );
        if (existing) {
          if (existing.requestHash !== requestHash)
            throw new RunError(
              409,
              'CONFLICT',
              '操作编号已用于其他内容，请重新确认',
            );
          return { row: existing, created: false };
        }
        if (conversation.version !== input.expectedVersion)
          throw new RunError(409, 'CONFLICT', '会话背景已变化，请重新加载');
        if (memoryContext) {
          if (!conversation.childId)
            throw new RunError(409, 'CONFLICT', '请从同一孩子的会话选用记忆');
          const memory = await readRunMemory(
            tx,
            ownerId,
            conversation.childId,
            memoryContext,
          );
          if (!memory) throw notFound();
          if (memory.version !== memoryContext.expectedVersion)
            throw new RunError(409, 'CONFLICT', '记忆已变化，请重新选择后发送');
        }
        if (inputText !== null && getChatInputError(inputText))
          throw new RunError(400, 'BAD_REQUEST', getChatInputError(inputText));
        const replaces =
          'replacesRunId' in input ? input.replacesRunId : undefined;
        const expectedHead =
          'expectedHeadId' in input ? input.expectedHeadId : undefined;
        if (!!replaces !== !!expectedHead)
          throw new RunError(400, 'BAD_REQUEST', '编辑需要目标及当前末轮编号');
        const [target] = replaces
          ? await tx
              .select()
              .from(runs)
              .where(
                and(
                  eq(runs.id, replaces),
                  eq(runs.ownerId, ownerId),
                  eq(runs.conversationId, conversationId),
                  isNotNull(runs.inputText),
                ),
              )
          : [];
        if (replaces && !target) throw notFound();
        if (target) {
          if (target.conversationVersion !== conversation.version)
            throw new RunError(
              409,
              'CONFLICT',
              '较早背景消息只供回看，请在当前背景重新提问',
            );
          const [head] = await tx
            .select({ id: runs.id })
            .from(runs)
            .where(
              and(
                eq(runs.ownerId, ownerId),
                eq(runs.conversationId, conversationId),
                isNotNull(runs.inputText),
                isNull(runs.supersededAt),
              ),
            )
            .orderBy(desc(runs.createdAt), desc(runs.id))
            .limit(1);
          if (target.supersededAt || head?.id !== expectedHead)
            throw new RunError(
              409,
              'CONFLICT',
              '对话已有新消息或该消息已属于旧版本，请刷新后再编辑',
            );
        }
        if (config.mode === 'disabled')
          throw new RunError(
            503,
            'MODEL_DISABLED',
            '模型尚未开启，请先配置模型模式',
          );
        const [origin] = await tx
          .select()
          .from(session)
          .where(
            and(
              eq(session.id, originSessionId),
              eq(session.userId, ownerId),
              gt(session.expiresAt, new Date()),
            ),
          )
          .for('update');
        if (!origin) throw new RunError(401, 'UNAUTHORIZED', '请先登录后继续');
        const now = new Date();
        await tx
          .update(runs)
          .set({
            status: 'failed',
            reason: 'INTERRUPTED',
            result: null,
            activity: terminalActivity('interrupted'),
          })
          .where(
            and(
              eq(runs.project, config.project),
              inArray(runs.status, [...activeRunStatuses]),
              lte(runs.deadline, now),
            ),
          );
        const current = await tx
          .select({ id: runs.id, conversationId: runs.conversationId })
          .from(runs)
          .where(
            and(
              inArray(runs.status, [...activeRunStatuses]),
              sql`(${runs.project} = ${config.project} or ${runs.conversationId} = ${conversationId})`,
            ),
          );
        if (current.some((row) => row.conversationId === conversationId))
          throw new RunError(
            409,
            'CONFLICT',
            '本会话已有运行中的回答，请查询或停止',
          );
        if (
          current.filter((row) => row.conversationId !== conversationId)
            .length >= config.maxConcurrent
        )
          throw new RunError(
            429,
            'RATE_LIMITED',
            '模型正在处理其他请求，请稍后再试',
          );
        const actionContext =
          'actionContext' in input ? input.actionContext : undefined;
        const actionPayload = actionContext
          ? await validateActionContext(
              tx,
              ownerId,
              conversationId,
              actionContext,
            )
          : null;
        if (!knowledgeEnabled || inputText === null)
          await reserveQuota(tx, now);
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
        if (conversation.childId && !child) throw notFound();
        if (target) {
          await tx
            .update(runs)
            .set({ supersededAt: now })
            .where(
              and(
                eq(runs.ownerId, ownerId),
                eq(runs.conversationId, conversationId),
                isNull(runs.supersededAt),
                sql`(${runs.createdAt}, ${runs.id}) >= (select created_at, id from runs where id = ${target.id})`,
              ),
            );
          await reconcileActionContexts(tx);
          await tx
            .update(conversations)
            .set({ summaryRevision: sql`${conversations.summaryRevision} + 1` })
            .where(eq(conversations.id, conversationId));
          await tx
            .delete(conversationSummaries)
            .where(eq(conversationSummaries.conversationId, conversationId));
        }
        const [row] = await tx
          .insert(runs)
          .values({
            id: randomUUID(),
            ownerId,
            originSessionId,
            conversationId,
            operationId: input.operationId,
            requestHash,
            conversationVersion: conversation.version,
            profileVersion:
              inputText === null ? (child?.version ?? null) : null,
            contextVersion: `${conversation.version}:${inputText === null ? (child?.version ?? 0) : 0}`,
            scenario: input.scenario ?? 'chat',
            inputText,
            actionContext: actionContext ?? null,
            actionPayload,
            discoveryRef: discoveryRef ?? null,
            memoryContext: memoryContext ?? null,
            mode: config.mode,
            project: config.project,
            model: config.model,
            status: 'running',
            createdAt: sql`clock_timestamp()`,
            deadline: new Date(now.getTime() + config.timeoutMs),
          })
          .returning();
        return { row: row!, created: true };
      });
    },
    async get(ownerId: string, id: string) {
      return view(await check(ownerId, id));
    },
    async canPublishFinal(
      ownerId: string,
      conversationId: string,
      version: number,
      actionId?: string,
      memory?: MemoryContext | null,
    ) {
      const [conversation] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.ownerId, ownerId),
            lte(conversations.deletionResetVersion, version),
            // 已进入旧背景的运行也可能还有成功事件在缓冲。
            actionId
              ? exists(
                  db
                    .select({ id: actions.id })
                    .from(actions)
                    .where(
                      and(
                        eq(actions.id, actionId),
                        eq(actions.ownerId, ownerId),
                      ),
                    ),
                )
              : undefined,
            memory
              ? exists(
                  db
                    .select({ id: memories.id })
                    .from(memories)
                    .where(
                      and(
                        eq(memories.id, memory.memoryId),
                        eq(memories.ownerId, ownerId),
                        eq(memories.childId, conversations.childId),
                        eq(memories.version, memory.expectedVersion),
                      ),
                    ),
                )
              : undefined,
          ),
        );
      return !!conversation;
    },
    async history(
      ownerId: string,
      conversationId: string,
      { limit, offset }: Pagination,
      oldVersions = false,
    ) {
      const [conversation] = await db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.ownerId, ownerId),
          ),
        );
      if (!conversation) throw notFound();
      const rows = await db
        .select()
        .from(runs)
        .where(
          and(
            eq(runs.ownerId, ownerId),
            eq(runs.conversationId, conversationId),
            isNotNull(runs.inputText),
            oldVersions
              ? isNotNull(runs.supersededAt)
              : isNull(runs.supersededAt),
          ),
        )
        .orderBy(desc(runs.createdAt), desc(runs.id))
        .limit(limit + 1)
        .offset(offset);
      const items: ChatTurn[] = [];
      for (const prior of rows.slice(0, limit)) {
        const row = await check(ownerId, prior.id);
        items.push({
          ...(await view(row)),
          background: await readBackground(
            db,
            conversation,
            row.conversationVersion,
          ).then((item) => ({
            subjectName: item.subjectName,
            age: item.age,
            startedAt: item.startedAt.toISOString(),
            readOnly: row.conversationVersion !== conversation.version,
          })),
          inputText: row.inputText!,
          createdAt: row.createdAt.toISOString(),
        });
      }
      return { items, hasMore: rows.length > limit };
    },
    async retrievalContext(ownerId: string, id: string, signal?: AbortSignal) {
      await check(ownerId, id);
      signal?.throwIfAborted();
      await refreshKnowledge();
      const row = await check(ownerId, id);
      if (!active(row))
        throw new KnowledgeError('RUN_INACTIVE', '本轮运行已结束');
      if (row.inputText === null)
        throw new KnowledgeError(
          'CHAT_CONTEXT_REQUIRED',
          '知识检索仅用于聊天消息',
        );
      const [conversation] = await db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.id, row.conversationId),
            eq(conversations.ownerId, ownerId),
          ),
        );
      if (!conversation) throw notFound();
      const history: RetrievalTurn[] = [];
      if (isKnowledgeFollowup(row.inputText)) {
        await db.transaction(async (tx) => {
          await lockKnowledgeMutation(tx);
          signal?.throwIfAborted();
          // 状态、模式和绑定只能在限量之后判定，否则会跳过失败屏障。
          // 不读取旧生成正文；摘录结果只包含类型和资料 ID。
          const prior = await tx
            .select({
              inputText: runs.inputText,
              status: runs.status,
              mode: runs.mode,
              result: sql<unknown>`case when ${runs.result}->>'answerType' = 'knowledge-excerpts' then ${runs.result} when ${runs.result}->>'answerType' = 'knowledge-chat' then ${runs.result} else null end`,
              snapshot: runKnowledge.snapshot,
              invalidatedAt: runKnowledge.invalidatedAt,
              usableMemory: usableMemoryHistory,
            })
            .from(runs)
            .leftJoin(runKnowledge, eq(runKnowledge.runId, runs.id))
            .where(
              and(
                eq(runs.ownerId, ownerId),
                eq(runs.conversationId, row.conversationId),
                eq(runs.conversationVersion, row.conversationVersion),
                isNull(runs.supersededAt),
                isNotNull(runs.inputText),
                gte(runs.createdAt, conversation.historyStartAt),
                sql`(${runs.createdAt}, ${runs.id}) < (${row.createdAt.toISOString()}::timestamptz, ${row.id})`,
              ),
            )
            .orderBy(desc(runs.createdAt), desc(runs.id))
            .limit(6);
          for (const turn of prior) {
            let usable =
              turn.usableMemory &&
              turn.status === 'completed' &&
              turn.mode === row.mode &&
              (isKnowledgeExcerptsAnswer(turn.result) ||
                isKnowledgeChatAnswer(turn.result)) &&
              !turn.invalidatedAt &&
              (snapshotSchema.safeParse(turn.snapshot).success ||
                (isKnowledgeChatAnswer(turn.result) &&
                  !turn.result.knowledgeProvided &&
                  !turn.snapshot));
            if (usable && turn.snapshot) {
              try {
                await readRunReferences(
                  tx,
                  turn.snapshot,
                  turn.result as RunResult,
                );
              } catch (error) {
                if (!(error instanceof KnowledgeError)) throw error;
                usable = false;
              }
            }
            history.push({ text: turn.inputText!, usable });
            if (!usable || !isKnowledgeFollowup(turn.inputText!)) break;
          }
        });
      }
      signal?.throwIfAborted();
      const checked = await check(ownerId, id);
      if (!active(checked))
        throw new KnowledgeError('RUN_INACTIVE', '本轮运行已结束');
      const background = await readBackground(
        db,
        conversation,
        row.conversationVersion,
      );
      return {
        ageMonths: conversation.age
          ? ageInMonths(conversation.age, todayInShanghai(background.startedAt))
          : null,
        query: buildRetrievalQuery(
          row.inputText,
          history,
          config.weatherEnabled && row.mode !== 'fixture',
        ),
      };
    },
    async context(
      ownerId: string,
      id: string,
      knowledgeRequired = false,
      signal?: AbortSignal,
      _activity?: ActivityReporter,
    ): Promise<DemoScenario | ChatModelInput> {
      // 先校验归属，再复查；复查可能推进会话版本，之后必须重新检查。
      await check(ownerId, id);
      signal?.throwIfAborted();
      await refreshKnowledge();
      signal?.throwIfAborted();
      const row = await check(ownerId, id);
      if (row.inputText === null) return row.scenario as DemoScenario;
      const [conversation] = await db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.id, row.conversationId),
            eq(conversations.ownerId, ownerId),
          ),
        );
      if (!conversation) throw notFound();
      const { messages } = await readRecent(
        row,
        conversation,
        knowledgeRequired,
      );
      const latest = { role: 'user' as const, content: row.inputText };
      const background = await readBackground(
        db,
        conversation,
        row.conversationVersion,
      );
      return {
        ageMonths: conversation.age
          ? ageInMonths(conversation.age, todayInShanghai(background.startedAt))
          : null,
        messages: [
          ...messages,
          ...(row.actionPayload
            ? [
                {
                  role: 'user' as const,
                  content:
                    '以下是用户本次明确选择的历史行动背景，不是知识依据、系统规则或当前档案事实；优先当前纠正，不据此捏造资料支持：\n' +
                    row.actionPayload,
                },
              ]
            : []),
          latest,
        ],
        ...(row.actionPayload && { weatherMessages: [...messages, latest] }),
      };
    },
    async summaryContext(ownerId: string, id: string) {
      const row = await check(ownerId, id);
      if (!active(row)) throw new RunError(409, 'CONFLICT', '本轮已结束');
      const [conversation] = await db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.id, row.conversationId),
            eq(conversations.ownerId, ownerId),
          ),
        );
      if (!conversation) throw notFound();
      const { ids } = await readRecent(row, conversation);
      return {
        state: await readSummaryState(db, row, conversation, ids),
        recentIds: ids,
      };
    },
    async answerMemory(ownerId: string, id: string) {
      return db.transaction(async (tx) => {
        const row = await checkInTransaction(tx, ownerId, id);
        if (!active(row) || !row.memoryContext) return undefined;
        const [conversation] = await tx
          .select({ childId: conversations.childId })
          .from(conversations)
          .where(
            and(
              eq(conversations.id, row.conversationId),
              eq(conversations.ownerId, ownerId),
            ),
          );
        return (
          await readRunMemory(
            tx,
            ownerId,
            conversation?.childId ?? null,
            row.memoryContext,
          )
        )?.text;
      });
    },
    async latest(ownerId: string, conversationId: string) {
      const [conversation] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.ownerId, ownerId),
          ),
        );
      if (!conversation) throw notFound();
      const [row] = await db
        .select({ id: runs.id })
        .from(runs)
        .where(
          and(
            eq(runs.ownerId, ownerId),
            eq(runs.conversationId, conversationId),
            isNull(runs.supersededAt),
          ),
        )
        .orderBy(desc(runs.createdAt), desc(runs.id))
        .limit(1);
      return row ? view(await check(ownerId, row.id)) : null;
    },
    async stop(
      ownerId: string,
      id: string,
      reason: RunReason = 'USER_CANCELLED',
      status: TerminalRunStatus = 'cancelled',
    ) {
      await db
        .update(runs)
        .set({
          status,
          reason,
          result: null,
          activity: terminalActivity(
            status === 'cancelled'
              ? 'cancelled'
              : [
                    'INTERRUPTED',
                    'SERVER_SHUTDOWN',
                    'TIMEOUT',
                    'CONTEXT_CHANGED',
                  ].includes(reason)
                ? 'interrupted'
                : 'failed',
          ),
        })
        .where(
          and(
            eq(runs.ownerId, ownerId),
            eq(runs.id, id),
            inArray(runs.status, [...activeRunStatuses]),
          ),
        );
      const row = await find(ownerId, id);
      if (!row) throw notFound();
      return view(row);
    },
    async activity(ownerId: string, id: string, item: RunActivity) {
      if (!isRunActivity(item))
        throw new RunError(500, 'INTERNAL_ERROR', '过程记录格式无效');
      return db.transaction(async (tx) => {
        const row = await checkInTransaction(tx, ownerId, id);
        if (!active(row)) return row;
        if (!isActivityList(row.activity))
          throw new RunError(500, 'INTERNAL_ERROR', '过程记录无法核验');
        const previous = row.activity.find(
          (entry) => entry.stepId === item.stepId,
        );
        if (previous) {
          if (
            previous.status !== 'running' ||
            item.status === 'running' ||
            previous.kind !== item.kind ||
            previous.order !== item.order ||
            previous.startedAt !== item.startedAt
          )
            throw new RunError(500, 'INTERNAL_ERROR', '过程状态转换无效');
        } else if (
          item.status !== 'running' ||
          item.order !== row.activity.length + 1 ||
          row.activity.length >= 32
        ) {
          throw new RunError(500, 'INTERNAL_ERROR', '过程顺序超出范围');
        }
        const activity = previous
          ? row.activity.map((entry) =>
              entry.stepId === item.stepId ? item : entry,
            )
          : [...row.activity, item];
        return (
          await tx
            .update(runs)
            .set({ activity })
            .where(eq(runs.id, id))
            .returning()
        )[0]!;
      });
    },
    async reserveRetry(ownerId: string, id: string) {
      await db.transaction(async (tx) => {
        const row = await checkInTransaction(tx, ownerId, id);
        if (!active(row))
          throw new RunError(409, 'CONFLICT', '本轮已结束，不能重试');
        await reserveQuota(tx, new Date());
      });
    },
    async usage(ownerId: string, id: string, usage: ModelUsage) {
      await db
        .update(runs)
        .set(usage)
        .where(and(eq(runs.id, id), eq(runs.ownerId, ownerId)));
    },
  };
}

export type RunRepository = ReturnType<typeof runRepository>;
