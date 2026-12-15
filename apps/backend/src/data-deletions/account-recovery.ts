import { randomUUID } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import { activeRunStatuses } from '@parenting/contracts';
import type { Database } from '../db/client.js';
import {
  accountRecoveryCheckpoint as checkpoint,
  conversations,
  conversationSummaries,
  runs,
  session,
  user,
} from '../db/schema.js';
import { lockKnowledgeMutation } from '../knowledge/vector-cleanup.js';
import { terminalActivity } from '../runs/activity.js';
import {
  AccountRecoveryError,
  type AccountRecoveryJournal,
  type AccountRecoveryState,
} from './recovery-journal.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

async function readCheckpoint(db: Pick<Database, 'select'>) {
  const [current] = await db.select().from(checkpoint);
  return current;
}

function lastDeletion(state: AccountRecoveryState) {
  return state.completed.at(-1)?.id ?? null;
}

function checkedPosition(
  current: Awaited<ReturnType<typeof readCheckpoint>>,
  state: AccountRecoveryState,
) {
  if (!current || current.journalId !== state.id)
    throw new AccountRecoveryError('数据库未登记到这份账号恢复记录');
  if (current.lastDeletionId === null) return 0;
  const position = state.completed.findIndex(
    ({ id }) => id === current.lastDeletionId,
  );
  if (position < 0) throw new AccountRecoveryError('恢复记录缺少数据库检查点');
  return position + 1;
}

function requireComplete(state: AccountRecoveryState) {
  if (state.pending)
    throw new AccountRecoveryError('账号恢复记录存在未确认的注销');
}

async function requireCurrent(
  db: Pick<Database, 'select'>,
  state: AccountRecoveryState,
) {
  requireComplete(state);
  if (
    checkedPosition(await readCheckpoint(db), state) !== state.completed.length
  )
    throw new AccountRecoveryError('数据库尚未应用最新账号注销记录');
}

export async function initializeAccountRecovery(
  db: Database,
  journal: AccountRecoveryJournal,
) {
  await journal.withLock(() =>
    db.transaction(async (tx) => {
      await lockKnowledgeMutation(tx);
      if (await readCheckpoint(tx))
        throw new AccountRecoveryError('数据库已登记账号恢复记录');
      const state: AccountRecoveryState = {
        version: 1,
        id: randomUUID(),
        completed: [],
        pending: null,
      };
      await journal.write(state, true);
      await tx.insert(checkpoint).values({ journalId: state.id });
    }),
  );
}

export async function verifyAccountRecovery(
  db: Database,
  journal?: AccountRecoveryJournal,
) {
  if (journal) {
    await journal.withLock(async () =>
      requireCurrent(db, await journal.read()),
    );
  } else if (await readCheckpoint(db)) {
    throw new AccountRecoveryError('已登记的数据库需要配置账号恢复记录');
  }
}

export async function recordedAccountDeletion<T>(
  db: Database,
  journal: AccountRecoveryJournal | undefined,
  accountId: string,
  operation: (tx: Transaction, prepare: () => Promise<void>) => Promise<T>,
) {
  if (!journal)
    return db.transaction((tx) =>
      operation(tx, async () => {
        if (await readCheckpoint(tx))
          throw new AccountRecoveryError('已登记的数据库需要配置账号恢复记录');
      }),
    );
  return journal.withLock(async () => {
    const state = await journal.read();
    const deletion = { id: randomUUID(), accountId };
    let prepared = false;
    let committing = false;
    let result: T;
    try {
      result = await db.transaction(async (tx) => {
        const receipt = await operation(tx, async () => {
          await requireCurrent(tx, state);
          await journal.write({ ...state, pending: deletion });
          prepared = true;
          await tx.update(checkpoint).set({ lastDeletionId: deletion.id });
        });
        committing = true;
        return receipt;
      });
    } catch (error) {
      // 如果已交给数据库提交，则单凭抛错不能判定事务回滚。
      if (prepared && !committing) await journal.write(state);
      throw error;
    }
    if (prepared)
      await journal.write({
        ...state,
        completed: [...state.completed, deletion],
      });
    return result;
  });
}

export async function settleCommittedAccountDeletion(
  db: Database,
  journal: AccountRecoveryJournal,
) {
  await journal.withLock(async () => {
    const state = await journal.read();
    const current = await readCheckpoint(db);
    if (
      !state.pending ||
      current?.journalId !== state.id ||
      current.lastDeletionId !== state.pending.id
    )
      throw new AccountRecoveryError('数据库检查点无法证明待确认注销已提交');
    await journal.write({
      ...state,
      completed: [...state.completed, state.pending],
      pending: null,
    });
  });
}

export async function replayAccountDeletions(
  db: Database,
  journal: AccountRecoveryJournal,
) {
  return journal.withLock(async () => {
    const state = await journal.read();
    requireComplete(state);
    return db.transaction(async (tx) => {
      const position = checkedPosition(await readCheckpoint(tx), state);
      let deletedAccounts = 0;
      for (const { accountId } of state.completed.slice(position)) {
        const result = await tx.delete(user).where(eq(user.id, accountId));
        deletedAccounts += result.rowCount ?? 0;
      }
      await tx.delete(session);
      await tx.delete(conversationSummaries);
      await tx
        .update(runs)
        .set({
          status: 'failed',
          reason: 'INTERRUPTED',
          result: null,
          activity: terminalActivity('interrupted'),
        })
        .where(inArray(runs.status, [...activeRunStatuses]));
      await tx.update(conversations).set({
        historyStartAt: sql`clock_timestamp()`,
        version: sql`${conversations.version} + 1`,
        deletionResetVersion: sql`${conversations.version} + 1`,
        summaryRevision: sql`${conversations.summaryRevision} + 1`,
      });
      await tx.update(checkpoint).set({ lastDeletionId: lastDeletion(state) });
      return {
        checkedDeletions: state.completed.length - position,
        deletedAccounts,
      };
    });
  });
}
